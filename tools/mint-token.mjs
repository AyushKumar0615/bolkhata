#!/usr/bin/env node
/**
 * mint-token.mjs — issue a device token for one shop.
 *
 * Usage:
 *   SYNC_SECRET=<secret> node tools/mint-token.mjs <shopId> [ttlDays]
 *   node tools/mint-token.mjs --new-secret
 *
 * Why a script and not an endpoint: an endpoint that hands out credentials is
 * the thing worth attacking, and enrolling a device happens roughly never. The
 * person who holds the secret mints a token and pastes it into Settings on the
 * device. The token names exactly one shop, so it can reach no other.
 *
 * The token is a credential. It is printed once, here, and never logged by the
 * server or stored anywhere but the device that will use it.
 */

import { issueToken, suggestSecret } from '../api/_lib/auth.js'

const [arg, ttl] = process.argv.slice(2)

if (arg === '--new-secret') {
  console.log('\nAdd this to your Vercel project as SYNC_SECRET (all environments):\n')
  console.log('  ' + suggestSecret() + '\n')
  console.log('Keep it out of the repository and out of any VITE_ variable:')
  console.log('anything prefixed VITE_ is compiled into the browser bundle.\n')
  console.log('ROTATING an existing secret? Do not just replace it, or every')
  console.log('device stops working at once. Instead:')
  console.log('  1. Copy the CURRENT value into SYNC_SECRET_PREVIOUS.')
  console.log('  2. Put the new value above into SYNC_SECRET.')
  console.log('  3. Re-mint a token per device and re-enrol them at leisure.')
  console.log('  4. Remove SYNC_SECRET_PREVIOUS once /api/health stops')
  console.log('     reporting rotating: true.\n')
  process.exit(0)
}

if (!arg) {
  console.error('Usage: SYNC_SECRET=<secret> node tools/mint-token.mjs <shopId> [ttlDays]')
  console.error('       node tools/mint-token.mjs --new-secret')
  process.exit(1)
}

if (!process.env.SYNC_SECRET) {
  console.error('SYNC_SECRET is not set in this shell. Generate one with --new-secret.')
  process.exit(1)
}

try {
  const token = issueToken(arg, ttl ? { ttlDays: Number(ttl) } : {})
  console.log('\nDevice token for shop ' + arg + ':\n')
  console.log('  ' + token + '\n')
  console.log('Paste it into Settings → Sync on the device. Treat it like a key.\n')
} catch (err) {
  console.error('Could not mint a token: ' + err.message)
  process.exit(1)
}
