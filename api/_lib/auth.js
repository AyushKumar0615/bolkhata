/**
 * auth.js — who is allowed to touch a shop's rows.
 *
 * The model is deliberately small and closed by default:
 *
 *   - Every data endpoint needs `Authorization: Bearer <device token>`.
 *   - A device token is `<shopId>.<issuedAt>.<expiry>.<hmac>`, where the HMAC
 *     is over the first three parts. The token names the shop, so a token can
 *     only ever reach one shop's rows.
 *   - If `SYNC_SECRET` is not set, every data endpoint refuses with
 *     `sync_not_configured`. An un-configured deployment is not an open one.
 *
 * Rotation is staged rather than a flag day. `SYNC_SECRET` signs new tokens;
 * `SYNC_SECRET_PREVIOUS`, if set, is still ACCEPTED for verification. So an
 * operator sets the new secret, every device keeps working on its old token,
 * and each one is re-enrolled at leisure. A token that verified against the
 * previous secret is reported as `stale: true` so the app can say "re-enrol
 * this device" instead of failing silently on the day the old secret is
 * finally removed.
 *
 * `SYNC_TOKENS_VALID_FROM` (epoch ms) is the emergency brake: every token
 * issued before that instant is refused, whichever secret signed it. That
 * revokes outstanding tokens without touching the signing secret, which is
 * what you want when one device is lost rather than when a secret leaked.
 *
 * There is no endpoint that hands out tokens. That is on purpose: an issuing
 * endpoint is the thing an attacker goes for, and a shopkeeper enrolling a
 * second device is a once-a-year event. Tokens are minted with
 * `node tools/mint-token.mjs <shopId>` by whoever holds the secret, and pasted
 * into Settings on the device. See API.md.
 *
 * What this is NOT: a user account system. There are no passwords here, so
 * there are no passwords to store, hash or leak. If Bolkhata ever grows real
 * multi-user accounts, this file is the seam that changes.
 */

import { createHmac, timingSafeEqual, randomBytes } from 'node:crypto'
import { ServiceError } from './http.js'

const DEFAULT_TTL_DAYS = 365

const MIN_SECRET_LENGTH = 32

function secret () {
  const s = process.env.SYNC_SECRET
  return s && s.length >= MIN_SECRET_LENGTH ? s : null
}

/** The outgoing secret, accepted but never used to sign. */
function previousSecret () {
  const s = process.env.SYNC_SECRET_PREVIOUS
  return s && s.length >= MIN_SECRET_LENGTH ? s : null
}

/** Tokens issued before this instant are refused regardless of signature. */
function validFrom () {
  const v = Number(process.env.SYNC_TOKENS_VALID_FROM)
  return Number.isFinite(v) && v > 0 ? v : 0
}

/** True when the deployment has been given a secret to sign tokens with. */
export function isAuthConfigured () {
  return secret() !== null
}

/** What /api/health reports about key rotation. Never includes a secret. */
export function describeAuth () {
  const configured = isAuthConfigured()
  return {
    configured,
    rotating: Boolean(previousSecret()),
    revokedBefore: validFrom() || null,
    note: !configured
      ? 'SYNC_SECRET is not set, so every data endpoint refuses. Nothing is readable or writable.'
      : previousSecret()
        ? 'A rotation is in progress: tokens signed with the previous secret are still accepted. Re-enrol devices, then remove SYNC_SECRET_PREVIOUS.'
        : 'Device tokens are required and verified.'
  }
}

function sign (payload, key) {
  return createHmac('sha256', key).update(payload).digest('base64url')
}

/** Mint a device token for one shop. Used by tools/mint-token.mjs, not by HTTP. */
export function issueToken (shopId, { ttlDays = DEFAULT_TTL_DAYS, key = secret(), now = Date.now() } = {}) {
  if (!key) throw new ServiceError('SYNC_SECRET is not set', 'sync_not_configured', 503)
  if (!shopId) throw new ServiceError('A shop id is required', 'shop_required', 400)
  if (String(shopId).includes('.')) {
    // The token is dot-delimited, so a shop id containing a dot would let a
    // crafted id shift the field boundaries.
    throw new ServiceError('A shop id may not contain a dot', 'shop_id_invalid', 400)
  }
  const expiry = now + ttlDays * 86400_000
  const payload = `${shopId}.${now}.${expiry}`
  return `${payload}.${sign(payload, key)}`
}

/** Constant-time compare that tolerates different lengths without throwing. */
function sameSignature (a, b) {
  const ab = Buffer.from(String(a))
  const bb = Buffer.from(String(b))
  if (ab.length !== bb.length) return false
  return timingSafeEqual(ab, bb)
}

/**
 * Verify a bearer token and return the shop it is scoped to.
 * Throws a ServiceError the caller can send straight back.
 */
export function verifyToken (token, { now = Date.now() } = {}) {
  const key = secret()
  if (!key) throw new ServiceError('Server sync is not configured', 'sync_not_configured', 503)
  if (!token) throw new ServiceError('A device token is required', 'token_missing', 401)

  const parts = String(token).split('.')
  if (parts.length !== 4) throw new ServiceError('Malformed device token', 'token_malformed', 401)

  const [shopId, issuedRaw, expiryRaw, signature] = parts
  const payload = `${shopId}.${issuedRaw}.${expiryRaw}`

  // Current secret first, then the outgoing one if a rotation is in progress.
  // Both are checked in constant time, and both are checked every time rather
  // than short-circuiting, so the answer takes the same work either way.
  const matchesCurrent = sameSignature(signature, sign(payload, key))
  const prev = previousSecret()
  const matchesPrevious = prev ? sameSignature(signature, sign(payload, prev)) : false

  if (!matchesCurrent && !matchesPrevious) {
    throw new ServiceError('Device token signature does not match', 'token_invalid', 401)
  }

  const issuedAt = Number(issuedRaw)
  const expiry = Number(expiryRaw)
  if (!Number.isFinite(expiry) || !Number.isFinite(issuedAt)) {
    throw new ServiceError('Malformed device token', 'token_malformed', 401)
  }
  if (!shopId) throw new ServiceError('Device token names no shop', 'token_malformed', 401)
  if (expiry < now) throw new ServiceError('Device token has expired', 'token_expired', 401)

  const cutoff = validFrom()
  if (cutoff && issuedAt < cutoff) {
    throw new ServiceError('Device token has been revoked', 'token_revoked', 401)
  }

  return {
    shopId,
    issuedAt,
    expiresAt: expiry,
    // True when only the outgoing secret matched: the device still works, but
    // it will stop the moment SYNC_SECRET_PREVIOUS is removed.
    stale: !matchesCurrent && matchesPrevious
  }
}

/**
 * Pull the caller's shop out of a request.
 *
 * Every endpoint calls this before it reads or writes anything, and then uses
 * the returned `shopId` INSTEAD of any shop id in the request body. That is the
 * isolation guarantee: a caller cannot name a shop, only prove one.
 */
export function requireShop (req, res = null) {
  const header = req.headers?.authorization || req.headers?.Authorization || ''
  const match = /^Bearer\s+(.+)$/i.exec(String(header).trim())
  const claim = verifyToken(match ? match[1].trim() : null)

  // Tell the device, on every response, that its token only still works
  // because the old secret is still accepted. Silence here is how a rotation
  // turns into an outage on the day the old secret is finally removed.
  if (claim.stale && res && typeof res.setHeader === 'function') {
    res.setHeader('X-Bolkhata-Token-Rotate', 'required')
  }
  return claim
}

/** A suggestion for the operator, printed by the mint tool. Never stored. */
export function suggestSecret () {
  return randomBytes(32).toString('base64url')
}
