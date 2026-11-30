/**
 * shared/txn-rules.js — what counts as a valid ledger entry.
 *
 * These rules were enforced only in the browser until 4.0. They now live here
 * so the server functions in `api/` reject exactly what the client rejects, and
 * with the same error codes — a client-side check is a convenience for the
 * person typing, never a guarantee about what reaches storage.
 *
 * No storage, no HTTP, no browser or Node API: pure predicates over plain
 * objects, so both sides can load this file and so it is cheap to test.
 */

import { assertPaise, MAX_PAISE } from './money.js'

export const TXN_TYPES = Object.freeze({ CREDIT: 'credit', PAYMENT: 'payment' })

/** The longest a customer name may be. Longer is a misheard sentence. */
export const MAX_NAME_LENGTH = 80

export class ValidationError extends Error {
  constructor (message, code, field) {
    super(message)
    this.name = 'ValidationError'
    this.code = code
    this.field = field
  }
}

/**
 * Validate the shape and amount of a transaction.
 *
 * Deliberately does NOT check that the customer exists or belongs to the shop:
 * that needs storage, so it belongs with whoever holds the rows. This is the
 * part that can be decided from the input alone.
 */
export function validateTransactionInput ({ shopId, customerId, type, amountPaise }) {
  if (!shopId) throw new ValidationError('Missing shop', 'shop_required', 'shopId')
  if (!customerId) throw new ValidationError('Missing customer', 'customer_required', 'customerId')
  if (type !== TXN_TYPES.CREDIT && type !== TXN_TYPES.PAYMENT) {
    throw new ValidationError(`Unknown transaction type: ${type}`, 'type_invalid', 'type')
  }
  try {
    assertPaise(amountPaise)
  } catch {
    throw new ValidationError('Amount must be whole paise', 'amount_not_integer', 'amount')
  }
  if (amountPaise <= 0) {
    throw new ValidationError('Amount must be more than zero', 'amount_zero', 'amount')
  }
  if (amountPaise > MAX_PAISE) {
    throw new ValidationError('Amount is implausibly large', 'amount_too_large', 'amount')
  }
}

/** Validate a customer name and return it trimmed. */
export function validateCustomerName (name) {
  const clean = String(name || '').trim()
  if (!clean) throw new ValidationError('Customer name is required', 'name_required', 'name')
  if (clean.length > MAX_NAME_LENGTH) {
    throw new ValidationError('Customer name is too long', 'name_too_long', 'name')
  }
  return clean
}

/** Keep digits and a leading plus; everything else in a spoken number is noise. */
export function normalisePhone (phone) {
  return String(phone || '').replace(/[^\d+]/g, '')
}

/** An idempotency key is required on every financial write. */
export function requireIdempotencyKey (key) {
  if (!key) {
    throw new ValidationError('Missing idempotency key', 'idempotency_required', 'idempotencyKey')
  }
  return String(key)
}
