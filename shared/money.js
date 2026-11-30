/**
 * shared/money.js — every rupee amount in Bolkhata is an integer number of paise.
 *
 * This file is imported by BOTH the browser app and the server functions in
 * `api/`. That is deliberate: a ledger with two validators eventually has two
 * different answers about what a valid amount is, and the one that disagrees
 * with the other is the one nobody tested. There is one rule set, here, with no
 * browser or Node API in it so either side can load it.
 *
 * Floats are not allowed near a ledger. 0.1 + 0.2 !== 0.3, and a shopkeeper
 * who finds a balance off by one paisa has no reason to trust the next
 * number the app shows them. Storing paise as integers makes addition exact.
 *
 * The rule: `amountPaise` is the only amount that is ever persisted.
 * Rupees exist for display and for what the owner speaks.
 */

export const PAISE_PER_RUPEE = 100

/** ₹10,00,000 per entry. Above this, assume a misheard amount and refuse. */
export const MAX_PAISE = 1000000 * PAISE_PER_RUPEE

export class MoneyError extends Error {
  constructor (message, code) {
    super(message)
    this.name = 'MoneyError'
    this.code = code
  }
}

/**
 * Convert rupees (number or string) to integer paise.
 * Rejects anything that is not a finite, positive, sane amount.
 */
export function toPaise (rupees) {
  if (rupees === null || rupees === undefined || rupees === '') {
    throw new MoneyError('Amount is required', 'amount_required')
  }
  const n = typeof rupees === 'string' ? Number(rupees.replace(/[₹,\s]/g, '')) : Number(rupees)
  if (!Number.isFinite(n)) {
    throw new MoneyError('Amount is not a number', 'amount_not_a_number')
  }
  if (n < 0) {
    throw new MoneyError('Amount cannot be negative', 'amount_negative')
  }
  // Round at the paise boundary, then verify we did not lose anything
  // meaningful — 250.004 is a typo, not a real amount.
  const paise = Math.round(n * PAISE_PER_RUPEE)
  if (Math.abs(n * PAISE_PER_RUPEE - paise) > 0.5) {
    throw new MoneyError('Amount has sub-paise precision', 'amount_precision')
  }
  if (paise === 0) {
    throw new MoneyError('Amount must be more than zero', 'amount_zero')
  }
  if (paise > MAX_PAISE) {
    throw new MoneyError('Amount is implausibly large', 'amount_too_large')
  }
  return paise
}

/** Integer paise → rupees as a number. For display only, never for storage. */
export function toRupees (paise) {
  return assertPaise(paise) / PAISE_PER_RUPEE
}

/** Throw unless this is a valid integer paise amount. */
export function assertPaise (paise) {
  if (!Number.isInteger(paise)) {
    throw new MoneyError('Paise amount must be an integer', 'paise_not_integer')
  }
  return paise
}

/**
 * Format for display, Indian digit grouping.
 * Whole rupees drop the decimals, because that is how a shop writes it —
 * "₹250", not "₹250.00". Paise show only when they exist.
 */
export function formatPaise (paise, { withSymbol = true, forceDecimals = false } = {}) {
  const sign = paise < 0 ? '-' : ''
  const abs = Math.abs(Math.trunc(Number(paise) || 0))
  const rupeePart = Math.floor(abs / PAISE_PER_RUPEE)
  const paisePart = abs % PAISE_PER_RUPEE

  const grouped = groupIndian(rupeePart)
  const decimals = paisePart > 0 || forceDecimals
    ? '.' + String(paisePart).padStart(2, '0')
    : ''

  return `${sign}${withSymbol ? '₹' : ''}${grouped}${decimals}`
}

/** 1234567 → "12,34,567" (Indian grouping: last 3, then pairs). */
export function groupIndian (n) {
  const s = String(Math.abs(Math.trunc(n)))
  if (s.length <= 3) return s
  const last3 = s.slice(-3)
  const rest = s.slice(0, -3)
  return rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last3
}

/** Exact sum. Inputs must already be integer paise. */
export function sumPaise (amounts) {
  let total = 0
  for (const a of amounts) total += assertPaise(a)
  return total
}

/**
 * Spoken form of an amount, for the read-back.
 * "250" not "250.00"; paise only when they are actually there.
 */
export function speakablePaise (paise) {
  const abs = Math.abs(Math.trunc(paise))
  const rupeePart = Math.floor(abs / PAISE_PER_RUPEE)
  const paisePart = abs % PAISE_PER_RUPEE
  if (paisePart === 0) return String(rupeePart)
  return `${rupeePart} point ${String(paisePart).padStart(2, '0')}`
}
