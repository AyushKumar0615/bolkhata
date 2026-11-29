/**
 * repository.js — the storage boundary.
 *
 * Everything above this file talks in domain terms (shops, customers,
 * transactions) and never mentions IndexedDB. That is the seam where a
 * Postgres-backed `HttpRepository` can be dropped in later: implement the
 * same handful of methods and nothing above has to change.
 *
 * Rules enforced here, not in the UI:
 *   - amounts are integer paise, validated
 *   - transaction type is 'credit' or 'payment', nothing else
 *   - every write is idempotent on `idempotencyKey`
 *   - every mutation writes an audit row in the SAME database transaction
 *   - financial rows are never updated in place and never deleted;
 *     a mistake is corrected by appending a reversal
 */

import { STORES, withTransaction, DbError } from './db.js'
import { newId, nameKey } from './ids.js'
import { assertPaise, MAX_PAISE } from './money.js'

export const TXN_TYPES = Object.freeze({ CREDIT: 'credit', PAYMENT: 'payment' })

export class ValidationError extends Error {
  constructor (message, code, field) {
    super(message)
    this.name = 'ValidationError'
    this.code = code
    this.field = field
  }
}

/* ------------------------------------------------------------------ *
 * Validation
 * ------------------------------------------------------------------ */

function validateTransactionInput ({ shopId, customerId, type, amountPaise }) {
  if (!shopId) throw new ValidationError('Missing shop', 'shop_required', 'shopId')
  if (!customerId) throw new ValidationError('Missing customer', 'customer_required', 'customerId')
  if (type !== TXN_TYPES.CREDIT && type !== TXN_TYPES.PAYMENT) {
    throw new ValidationError(`Unknown transaction type: ${type}`, 'type_invalid', 'type')
  }
  try {
    assertPaise(amountPaise)
  } catch (err) {
    throw new ValidationError('Amount must be whole paise', 'amount_not_integer', 'amount')
  }
  if (amountPaise <= 0) {
    throw new ValidationError('Amount must be more than zero', 'amount_zero', 'amount')
  }
  if (amountPaise > MAX_PAISE) {
    throw new ValidationError('Amount is implausibly large', 'amount_too_large', 'amount')
  }
}

/* ------------------------------------------------------------------ *
 * Audit log — append only
 * ------------------------------------------------------------------ */

function auditRow ({ shopId, action, entityId, entityType, before = null, after = null, meta = null }) {
  return {
    id: newId('a'),
    shopId,
    action,
    entityType,
    entityId,
    before,
    after,
    meta,
    at: Date.now()
  }
}

/* ------------------------------------------------------------------ *
 * Shops
 * ------------------------------------------------------------------ */

export async function createShop ({ name, ownerName = '', lang = 'hi-IN' }) {
  const shop = {
    id: newId('shop'),
    name: String(name || '').trim() || 'My Shop',
    ownerName: String(ownerName || '').trim(),
    lang,
    createdAt: Date.now()
  }
  await withTransaction([STORES.shops, STORES.audit], 'readwrite', async (s) => {
    await s[STORES.shops].add(shop)
    await s[STORES.audit].add(auditRow({
      shopId: shop.id, action: 'shop.created', entityType: 'shop', entityId: shop.id, after: shop
    }))
  })
  return shop
}

export function listShops () {
  return withTransaction(STORES.shops, 'readonly', (s) => s[STORES.shops].getAll())
}

export async function updateShop (shopId, patch) {
  return withTransaction([STORES.shops, STORES.audit], 'readwrite', async (s) => {
    const before = await s[STORES.shops].get(shopId)
    if (!before) throw new ValidationError('Shop not found', 'shop_not_found', 'shopId')
    const after = { ...before, ...patch, id: before.id, createdAt: before.createdAt }
    await s[STORES.shops].put(after)
    await s[STORES.audit].add(auditRow({
      shopId, action: 'shop.updated', entityType: 'shop', entityId: shopId, before, after
    }))
    return after
  })
}

/* ------------------------------------------------------------------ *
 * Customers
 * ------------------------------------------------------------------ */

export async function createCustomer ({ shopId, name, phone = '', lang = 'hi-IN', note = '' }) {
  const clean = String(name || '').trim()
  if (!shopId) throw new ValidationError('Missing shop', 'shop_required', 'shopId')
  if (!clean) throw new ValidationError('Customer name is required', 'name_required', 'name')
  if (clean.length > 80) throw new ValidationError('Customer name is too long', 'name_too_long', 'name')

  const key = nameKey(clean)

  return withTransaction([STORES.customers, STORES.audit], 'readwrite', async (s) => {
    // One customer per name per shop. Two people genuinely called the same
    // thing need distinguishing names, which is also how the owner tells
    // them apart out loud.
    const existing = await s[STORES.customers].index('shopId_name').get([shopId, key])
    if (existing) return existing

    const customer = {
      id: newId('c'),
      shopId,
      name: clean,
      nameKey: key,
      phone: String(phone || '').replace(/[^\d+]/g, ''),
      lang,
      note: String(note || ''),
      archived: false,
      createdAt: Date.now()
    }
    await s[STORES.customers].add(customer)
    await s[STORES.audit].add(auditRow({
      shopId, action: 'customer.created', entityType: 'customer', entityId: customer.id, after: customer
    }))
    return customer
  })
}

export function listCustomers (shopId) {
  return withTransaction(STORES.customers, 'readonly', (s) =>
    s[STORES.customers].index('shopId').getAll(shopId)
  )
}

export async function updateCustomer (customerId, patch) {
  return withTransaction([STORES.customers, STORES.audit], 'readwrite', async (s) => {
    const before = await s[STORES.customers].get(customerId)
    if (!before) throw new ValidationError('Customer not found', 'customer_not_found', 'customerId')

    const next = { ...before, ...patch, id: before.id, shopId: before.shopId, createdAt: before.createdAt }
    if (patch.name !== undefined) {
      const clean = String(patch.name || '').trim()
      if (!clean) throw new ValidationError('Customer name is required', 'name_required', 'name')
      next.name = clean
      next.nameKey = nameKey(clean)
    }
    if (patch.phone !== undefined) next.phone = String(patch.phone || '').replace(/[^\d+]/g, '')

    await s[STORES.customers].put(next)
    await s[STORES.audit].add(auditRow({
      shopId: before.shopId, action: 'customer.updated', entityType: 'customer',
      entityId: customerId, before, after: next
    }))
    return next
  })
}

/* ------------------------------------------------------------------ *
 * Transactions
 * ------------------------------------------------------------------ */

/**
 * Append a transaction.
 *
 * `idempotencyKey` must be generated once per intended entry (when the draft
 * is created) and reused on retries. A second call with the same key returns
 * the row already written instead of writing a second one — which is what
 * stops a double tap, or a voice "haan" racing a button press, from charging
 * a customer twice.
 */
export async function recordTransaction (input) {
  const {
    shopId, customerId, type, amountPaise,
    idempotencyKey, source = 'manual', transcript = '', note = '', at = Date.now()
  } = input

  validateTransactionInput({ shopId, customerId, type, amountPaise })
  if (!idempotencyKey) {
    throw new ValidationError('Missing idempotency key', 'idempotency_required', 'idempotencyKey')
  }

  const txn = {
    id: newId('t'),
    shopId,
    customerId,
    type,
    amountPaise,
    idempotencyKey: String(idempotencyKey),
    source,
    transcript: String(transcript || ''),
    note: String(note || ''),
    reversalOf: null,
    reversedBy: null,
    at
  }

  return withTransaction(
    [STORES.transactions, STORES.customers, STORES.audit],
    'readwrite',
    async (s) => {
      const customer = await s[STORES.customers].get(customerId)
      if (!customer) {
        throw new ValidationError('Customer not found', 'customer_not_found', 'customerId')
      }
      if (customer.shopId !== shopId) {
        // Isolation check: a transaction may never cross shops.
        throw new ValidationError('Customer belongs to another shop', 'shop_mismatch', 'customerId')
      }

      const already = await s[STORES.transactions].index('idempotencyKey').get(txn.idempotencyKey)
      if (already) return { transaction: already, duplicate: true }

      await s[STORES.transactions].add(txn)
      await s[STORES.audit].add(auditRow({
        shopId, action: 'transaction.recorded', entityType: 'transaction',
        entityId: txn.id, after: txn, meta: { source }
      }))
      return { transaction: txn, duplicate: false }
    }
  ).catch((err) => {
    // The unique index is the real guard; if two writes race, the loser
    // lands here and we return the winner rather than surfacing an error.
    if (err instanceof DbError && err.code === 'constraint') {
      return findByIdempotencyKey(txn.idempotencyKey).then((existing) => {
        if (existing) return { transaction: existing, duplicate: true }
        throw err
      })
    }
    throw err
  })
}

export function findByIdempotencyKey (key) {
  return withTransaction(STORES.transactions, 'readonly', (s) =>
    s[STORES.transactions].index('idempotencyKey').get(String(key))
  )
}

/**
 * Correct a mistake by appending an equal and opposite transaction.
 *
 * The original row is never edited beyond a `reversedBy` pointer and never
 * deleted, so the history still shows what happened and when it was undone.
 * Both rows stay visible in the customer's ledger.
 */
export async function reverseTransaction (transactionId, { reason = '', idempotencyKey } = {}) {
  if (!idempotencyKey) {
    throw new ValidationError('Missing idempotency key', 'idempotency_required', 'idempotencyKey')
  }

  return withTransaction(
    [STORES.transactions, STORES.audit],
    'readwrite',
    async (s) => {
      const original = await s[STORES.transactions].get(transactionId)
      if (!original) {
        throw new ValidationError('Transaction not found', 'transaction_not_found', 'transactionId')
      }
      if (original.reversedBy) {
        const existing = await s[STORES.transactions].get(original.reversedBy)
        return { reversal: existing, original, duplicate: true }
      }
      if (original.reversalOf) {
        throw new ValidationError('A reversal cannot itself be reversed', 'already_a_reversal')
      }

      const already = await s[STORES.transactions].index('idempotencyKey').get(String(idempotencyKey))
      if (already) {
        return { reversal: already, original, duplicate: true }
      }

      const reversal = {
        id: newId('t'),
        shopId: original.shopId,
        customerId: original.customerId,
        // Opposite direction, same magnitude.
        type: original.type === TXN_TYPES.CREDIT ? TXN_TYPES.PAYMENT : TXN_TYPES.CREDIT,
        amountPaise: original.amountPaise,
        idempotencyKey: String(idempotencyKey),
        source: 'reversal',
        transcript: '',
        note: reason ? `Reversal: ${reason}` : 'Reversal',
        reversalOf: original.id,
        reversedBy: null,
        at: Date.now()
      }

      const updatedOriginal = { ...original, reversedBy: reversal.id }

      await s[STORES.transactions].add(reversal)
      await s[STORES.transactions].put(updatedOriginal)
      await s[STORES.audit].add(auditRow({
        shopId: original.shopId,
        action: 'transaction.reversed',
        entityType: 'transaction',
        entityId: original.id,
        before: original,
        after: updatedOriginal,
        meta: { reversalId: reversal.id, reason }
      }))

      return { reversal, original: updatedOriginal, duplicate: false }
    }
  )
}

export function listTransactions (shopId) {
  return withTransaction(STORES.transactions, 'readonly', (s) =>
    s[STORES.transactions].index('shopId').getAll(shopId)
  )
}

export function listAudit (shopId, limit = 500) {
  return withTransaction(STORES.audit, 'readonly', (s) =>
    s[STORES.audit].index('shopId_at').getAll(
      IDBKeyRange.bound([shopId, 0], [shopId, Date.now() + 1])
    )
  ).then((rows) => rows.sort((a, b) => b.at - a.at).slice(0, limit))
}

export async function appendAudit (entry) {
  return withTransaction(STORES.audit, 'readwrite', (s) =>
    s[STORES.audit].add(auditRow(entry))
  )
}
