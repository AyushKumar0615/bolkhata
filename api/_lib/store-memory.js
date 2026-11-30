/**
 * store-memory.js — the reference driver.
 *
 * Purpose, in order of importance:
 *   1. It lets the whole API be exercised by tests with nothing provisioned,
 *      so the validation, isolation and idempotency rules are actually proven
 *      rather than asserted in a README.
 *   2. It lets a fresh deployment answer `/api/health` truthfully instead of
 *      500-ing on a missing database.
 *
 * It is NOT storage. `durable` is false and `/api/health` says so in words,
 * because on a serverless platform each instance has its own Map and instances
 * come and go. Anything that reads `durable` must refuse to call this sync.
 *
 * Keyed by shop at the top level so a lookup physically cannot reach another
 * shop's rows even if a caller passed the wrong id.
 */

function emptyShop () {
  return {
    shop: null,
    customers: new Map(),       // id -> customer
    byNameKey: new Map(),       // nameKey -> id
    transactions: new Map(),    // id -> txn
    byIdempotency: new Map(),   // idempotencyKey -> id
    audit: [],
    reminders: []
  }
}

export function createMemoryStore () {
  const shops = new Map()
  const bucket = (shopId) => {
    if (!shops.has(shopId)) shops.set(shopId, emptyShop())
    return shops.get(shopId)
  }
  const clone = (v) => (v == null ? v : structuredClone(v))

  return {
    name: 'memory',
    durable: false,

    async init () { /* nothing to open */ },

    async getShop (shopId) { return clone(bucket(shopId).shop) },

    async upsertShop (shop) {
      const b = bucket(shop.id)
      b.shop = { ...clone(b.shop), ...clone(shop) }
      return clone(b.shop)
    },

    async getCustomer (shopId, id) { return clone(bucket(shopId).customers.get(id)) ?? null },

    async listCustomers (shopId) { return [...bucket(shopId).customers.values()].map(clone) },

    async upsertCustomer (customer) {
      const b = bucket(customer.shopId)
      const prev = b.customers.get(customer.id)
      if (prev && prev.nameKey !== customer.nameKey) b.byNameKey.delete(prev.nameKey)
      b.customers.set(customer.id, clone(customer))
      b.byNameKey.set(customer.nameKey, customer.id)
      return clone(customer)
    },

    async findCustomerByNameKey (shopId, nameKey) {
      const b = bucket(shopId)
      const id = b.byNameKey.get(nameKey)
      return id ? clone(b.customers.get(id)) : null
    },

    async listTransactions (shopId, { since = 0, limit = 5000 } = {}) {
      return [...bucket(shopId).transactions.values()]
        .filter((t) => t.at >= since)
        .sort((a, b) => a.at - b.at)
        .slice(0, limit)
        .map(clone)
    },

    async getTransaction (shopId, id) { return clone(bucket(shopId).transactions.get(id)) ?? null },

    async findByIdempotencyKey (shopId, key) {
      const b = bucket(shopId)
      const id = b.byIdempotency.get(String(key))
      return id ? clone(b.transactions.get(id)) : null
    },

    /**
     * Insert, or report the row that already holds this idempotency key.
     *
     * The check and the set happen with no await between them, so on a single
     * thread this is as atomic as the unique index the Postgres driver relies
     * on. Returns `{ transaction, duplicate }` either way — never two rows,
     * and never an error the caller has to interpret as success.
     */
    async insertTransaction (txn) {
      const b = bucket(txn.shopId)
      const existingId = b.byIdempotency.get(txn.idempotencyKey)
      if (existingId) return { transaction: clone(b.transactions.get(existingId)), duplicate: true }
      b.transactions.set(txn.id, clone(txn))
      b.byIdempotency.set(txn.idempotencyKey, txn.id)
      return { transaction: clone(txn), duplicate: false }
    },

    /**
     * Insert a transaction and its audit row as one indivisible step.
     *
     * No `await` between the two pushes, so on a single thread nothing can
     * observe the gap. If the audit append throws, the transaction and its
     * index entries are rolled back by hand before the error escapes — a row
     * with no audit trail is exactly what this method exists to prevent.
     */
    async insertTransactionWithAudit (txn, audit) {
      const b = bucket(txn.shopId)
      const existingId = b.byIdempotency.get(txn.idempotencyKey)
      if (existingId) return { transaction: clone(b.transactions.get(existingId)), duplicate: true }

      b.transactions.set(txn.id, clone(txn))
      b.byIdempotency.set(txn.idempotencyKey, txn.id)
      try {
        b.audit.push(clone(audit))
      } catch (err) {
        b.transactions.delete(txn.id)
        b.byIdempotency.delete(txn.idempotencyKey)
        throw err
      }
      return { transaction: clone(txn), duplicate: false }
    },

    /**
     * Append a reversal, point the original at it, and audit — all or nothing.
     */
    async applyReversal ({ reversal, originalId, shopId, audit }) {
      const b = bucket(shopId)
      const existingId = b.byIdempotency.get(reversal.idempotencyKey)
      if (existingId) {
        return {
          reversal: clone(b.transactions.get(existingId)),
          original: clone(b.transactions.get(originalId)),
          duplicate: true
        }
      }
      const original = b.transactions.get(originalId)
      if (!original) return { reversal: null, original: null, duplicate: false }

      const snapshot = clone(original)
      b.transactions.set(reversal.id, clone(reversal))
      b.byIdempotency.set(reversal.idempotencyKey, reversal.id)
      const updated = { ...original, reversedBy: reversal.id }
      b.transactions.set(originalId, updated)
      try {
        b.audit.push(clone(audit))
      } catch (err) {
        b.transactions.delete(reversal.id)
        b.byIdempotency.delete(reversal.idempotencyKey)
        b.transactions.set(originalId, snapshot)
        throw err
      }
      return { reversal: clone(reversal), original: clone(updated), duplicate: false }
    },

    async markReversed (shopId, id, reversalId) {
      const b = bucket(shopId)
      const row = b.transactions.get(id)
      if (!row) return null
      const next = { ...row, reversedBy: reversalId }
      b.transactions.set(id, next)
      return clone(next)
    },

    async appendAudit (row) {
      bucket(row.shopId).audit.push(clone(row))
      return clone(row)
    },

    async listAudit (shopId, limit = 500) {
      return bucket(shopId).audit.slice().sort((a, b) => b.at - a.at).slice(0, limit).map(clone)
    },

    async appendReminder (row) {
      bucket(row.shopId).reminders.push(clone(row))
      return clone(row)
    },

    async listReminders (shopId, limit = 200) {
      return bucket(shopId).reminders.slice().sort((a, b) => b.at - a.at).slice(0, limit).map(clone)
    },

    /** Test-only: forget everything. Not part of the port. */
    __reset () { shops.clear() }
  }
}
