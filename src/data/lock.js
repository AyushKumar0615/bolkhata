/**
 * lock.js — PIN lock for the app.
 *
 * What this does: stops someone who picks up the unlocked phone from reading
 * or changing the khata through the app.
 *
 * What this does NOT do: encrypt anything. The ledger sits in IndexedDB in
 * plain form, and anyone with developer tools on the device can still read
 * it. Saying otherwise would be a lie a shopkeeper might rely on.
 *
 * The PIN is stored as a PBKDF2-SHA256 hash with a random salt, so the PIN
 * itself is not recoverable from storage. WebCrypto is built into the
 * browser, so this costs nothing and adds no dependency.
 */

import { getMeta, setMeta } from './db.js'

const META_KEY = 'lock'
const ITERATIONS = 210000 // OWASP's 2023 floor for PBKDF2-SHA256
const KEY_LENGTH = 256

const subtle = typeof crypto !== 'undefined' ? crypto.subtle : null
export const lockSupported = !!subtle

function toHex (buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function derive (pin, saltHex, iterations = ITERATIONS) {
  const salt = Uint8Array.from(saltHex.match(/.{2}/g).map((h) => parseInt(h, 16)))
  const material = await subtle.importKey(
    'raw', new TextEncoder().encode(String(pin)), 'PBKDF2', false, ['deriveBits']
  )
  const bits = await subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, material, KEY_LENGTH
  )
  return toHex(bits)
}

export function validatePin (pin) {
  const s = String(pin || '')
  if (!/^\d{4,8}$/.test(s)) return 'PIN must be 4 to 8 digits'
  if (/^(\d)\1+$/.test(s)) return 'PIN cannot be the same digit repeated'
  if ('0123456789'.includes(s) || '9876543210'.includes(s)) return 'PIN cannot be a run of digits'
  return null
}

export async function isLockSet () {
  const row = await getMeta(META_KEY)
  return !!row?.hash
}

export async function setPin (pin) {
  if (!lockSupported) throw new Error('This browser cannot secure a PIN')
  const problem = validatePin(pin)
  if (problem) throw new Error(problem)

  const salt = toHex(crypto.getRandomValues(new Uint8Array(16)))
  const hash = await derive(pin, salt)
  await setMeta(META_KEY, { salt, hash, iterations: ITERATIONS, setAt: Date.now(), failures: 0 })
  return true
}

export async function verifyPin (pin) {
  const row = await getMeta(META_KEY)
  if (!row?.hash) return { ok: true, reason: 'no_lock' }

  const lockedUntil = row.lockedUntil || 0
  if (lockedUntil > Date.now()) {
    return { ok: false, reason: 'throttled', retryInMs: lockedUntil - Date.now() }
  }

  const candidate = await derive(pin, row.salt, row.iterations || ITERATIONS)
  // Constant-time-ish compare. Both are same-length hex from the same KDF.
  let diff = candidate.length ^ row.hash.length
  for (let i = 0; i < Math.max(candidate.length, row.hash.length); i++) {
    diff |= (candidate.charCodeAt(i) || 0) ^ (row.hash.charCodeAt(i) || 0)
  }

  if (diff === 0) {
    await setMeta(META_KEY, { ...row, failures: 0, lockedUntil: 0 })
    return { ok: true }
  }

  // Back off after repeated wrong PINs, so the 4-digit space is not
  // brute-forceable by someone holding the phone.
  const failures = (row.failures || 0) + 1
  const penalty = failures >= 5 ? Math.min(2 ** (failures - 4), 60) * 1000 : 0
  await setMeta(META_KEY, {
    ...row, failures, lockedUntil: penalty ? Date.now() + penalty : 0
  })
  return { ok: false, reason: 'wrong', failures, retryInMs: penalty }
}

export async function changePin (currentPin, nextPin) {
  const check = await verifyPin(currentPin)
  if (!check.ok) throw new Error('Current PIN is not correct')
  return setPin(nextPin)
}

export async function removePin (currentPin) {
  const check = await verifyPin(currentPin)
  if (!check.ok) throw new Error('Current PIN is not correct')
  await setMeta(META_KEY, {})
  return true
}
