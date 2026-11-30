/**
 * service.js — the financial rules, server side.
 *
 * This is the server's counterpart to `src/data/repository.js`, and it keeps
 * the same four promises:
 *
 *   - amounts are integer paise, validated by the SAME shared module the
 *     browser uses (`shared/txn-rules.js`), not a second implementation
 *   - every write is idempotent on `idempotencyKey`
 *   - a shop can only ever reach its own rows: `shopId` comes from the verified
 *     token, never from the request body
 *   - nothing is edited in place and nothing is deleted; a mistake is corrected
 *     by appending a reversal, and every mutation appends an audit row
 *
 * The transaction row and its audit row are written as ONE indivisible
 * operation, through `store.insertTransactionWithAudit` and
 * `store.applyReversal`. Earlier versions appended the audit row afterwards,
 * which meant a failure in between left a financial row with no audit trail and
 * nothing to notice it. A write that cannot record why it happened is not a
 * write this service will report as successful.
 */

import { newId, nameKey } from '../../shared/ids.js'
import {
  TXN_TYPES,
  validateTransactionInput,
  validateCustomerName,
  normalisePhone,
  requireIdempotencyKey
} from '../../shared/txn-rules.js'
import { ServiceError } from './http.js'

const auditRow = ({ shopId, action, entityType, entityId, before = null, after = null, meta = null }) => ({
  id: newId('a'), shopId, action, entityType, entityId, before, after, meta, at: Date.now()
})

/* ---------------------------------------------------------------- *
 * Customers
 * ---------------------------------------------------------------- */

export async function createCustomer (store, shopId, { name, phone = '', lang = 'hi-IN', note = '' }) {
  const clean = validateCustomerName(name)
  const key = nameKey(clean)

  const existing = await store.findCustomerByNameKey(shopId, key)
  if (existing) return { customer: existing, duplicate: true }

  const customer = {
    id: newId('c'),
    shopId,
    name: clean,
    nameKey: key,
    phone: normalisePhone(phone),
    lang,
    note: String(note || ''),
    archived: false,
    createdAt: Date.now()
  }
  await store.upsertCustomer(customer)
  await store.appendAudit(auditRow({
    shopId, action: 'customer.created', entityType: 'customer', entityId: customer.id, after: customer
  }))
  return { customer, duplicate: false }
}

export async function updateCustomer (store, shopId, customerId, patch) {
  const before = await store.getCustomer(shopId, customerId)
  if (!before) throw new ServiceError('Customer not found', 'customer_not_found', 404)

  const next = { ...before, ...patch, id: before.id, shopId: before.shopId, createdAt: before.createdAt }
  if (patch.name !== undefined) {
    next.name = validateCustomerName(patch.name)
    next.nameKey = nameKey(next.name)
  }
  if (patch.phone !== undefined) next.phone = normalisePhone(patch.phone)

  await store.upsertCustomer(next)
  await store.appendAudit(auditRow({
    shopId, action: 'customer.updated', entityType: 'customer', entityId: customerId, before, after: next
  }))
  return { customer: next }
}

export const listCustomers = (store, shopId) => store.listCustomers(shopId)

/* ---------------------------------------------------------------- *
 * Transactions
 * ---------------------------------------------------------------- */

/**
 * Append a credit or a payment.
 *
 * `shopId` is the caller's proven shop. Any `shopId` in the body is ignored,
 * so a token for one shop cannot write into another even by asking nicely.
 */
export async function recordTransaction (store, shopId, input) {
  const {
    customerId, type, amountPaise, idempotencyKey,
    source = 'api', transcript = '', note = '', at = Date.now()
  } = input

  validateTransactionInput({ shopId, customerId, type, amountPaise })
  const key = requireIdempotencyKey(idempotencyKey)

  // Replay check first: a retry of a write we already accepted must not be
  // able to fail validation-of-existence later and look like a new error.
  const already = await store.findByIdempotencyKey(shopId, key)
  if (already) return { transaction: already, duplicate: true }

  const customer = await store.getCustomer(shopId, customerId)
  if (!customer) throw new ServiceError('Customer not found', 'customer_not_found', 404)
  if (customer.shopId !== shopId) {
    throw new ServiceError('Customer belongs to another shop', 'shop_mismatch', 403)
  }

  const txn = {
    id: newId('t'),
    shopId,
    customerId,
    type,
    amountPaise,
    idempotencyKey: key,
    source: String(source || 'api'),
    transcript: String(transcript || ''),
    note: String(note || ''),
    reversalOf: null,
    reversedBy: null,
    at: Number(at) || Date.now()
  }

  // One call, one atomic write. If the audit row cannot be stored, the
  // transaction is not stored either and this throws rather than returning.
  return store.insertTransactionWithAudit(txn, auditRow({
    shopId, action: 'transaction.recorded', entityType: 'transaction',
    entityId: txn.id, after: txn, meta: { source: txn.source }
  }))
}

/** Correct a mistake with an equal and opposite row. The original survives. */
export async function reverseTransaction (store, shopId, transactionId, { reason = '', idempotencyKey } = {}) {
  const key = requireIdempotencyKey(idempotencyKey)

  const original = await store.getTransaction(shopId, transactionId)
  if (!original) throw new ServiceError('Transaction not found', 'transaction_not_found', 404)
  if (original.shopId !== shopId) {
    throw new ServiceError('Transaction belongs to another shop', 'shop_mismatch', 403)
  }
  if (original.reversedBy) {
    const existing = await store.getTransaction(shopId, original.reversedBy)
    return { reversal: existing, original, duplicate: true }
  }
  if (original.reversalOf) {
    throw new ServiceError('A reversal cannot itself be reversed', 'already_a_reversal', 409)
  }

  const already = await store.findByIdempotencyKey(shopId, key)
  if (already) return { reversal: already, original, duplicate: true }

  const reversal = {
    id: newId('t'),
    shopId,
    customerId: original.customerId,
    type: original.type === TXN_TYPES.CREDIT ? TXN_TYPES.PAYMENT : TXN_TYPES.CREDIT,
    amountPaise: original.amountPaise,
    idempotencyKey: key,
    source: 'reversal',
    transcript: '',
    note: reason ? `Reversal: ${reason}` : 'Reversal',
    reversalOf: original.id,
    reversedBy: null,
    at: Date.now()
  }

  // Insert the reversal, point the original at it, and audit — all or nothing.
  const result = await store.applyReversal({
    reversal,
    originalId: original.id,
    shopId,
    audit: auditRow({
      shopId,
      action: 'transaction.reversed',
      entityType: 'transaction',
      entityId: original.id,
      before: original,
      after: { ...original, reversedBy: reversal.id },
      meta: { reversalId: reversal.id, reason }
    })
  })

  if (!result.reversal) {
    throw new ServiceError('Transaction not found', 'transaction_not_found', 404)
  }
  return result
}

export const listTransactions = (store, shopId, opts) => store.listTransactions(shopId, opts)
