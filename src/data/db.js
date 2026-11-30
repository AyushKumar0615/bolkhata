/**
 * db.js — a small promise wrapper over IndexedDB. No dependencies.
 *
 * Why IndexedDB rather than localStorage:
 *   - localStorage stores one string. Every new entry re-serialises the whole
 *     ledger, and a failed write loses everything, not just the new row.
 *   - IndexedDB gives real transactions across multiple stores, so a
 *     transaction row and its audit entry either both land or neither does.
 *   - It gives indexes, so a unique index can enforce idempotency for us
 *     rather than us checking-then-writing (which races).
 *   - It is asynchronous, so a large ledger does not block the main thread
 *     while the owner is mid-sentence.
 *
 * This file knows nothing about shops, customers or money. It is the
 * storage mechanism only; `ledger.js` holds the domain rules.
 */

export const DB_NAME = 'bolkhata'
export const DB_VERSION = 2

export const STORES = {
  shops: 'shops',
  customers: 'customers',
  transactions: 'transactions',
  audit: 'audit',
  meta: 'meta',
  // Added in v2. The durable queue of writes that have not reached a server
  // yet. Empty, and never written to, unless the owner has turned sync on.
  outbox: 'outbox'
}

export class DbError extends Error {
  constructor (message, code, cause) {
    super(message)
    this.name = 'DbError'
    this.code = code
    this.cause = cause
  }
}

let dbPromise = null

export function isSupported () {
  return typeof indexedDB !== 'undefined'
}

/** Open (and if needed create) the database. Cached. */
export function openDb () {
  if (dbPromise) return dbPromise
  if (!isSupported()) {
    return Promise.reject(new DbError('IndexedDB is not available in this browser', 'unsupported'))
  }

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)

    req.onupgradeneeded = (event) => {
      const db = req.result
      const from = event.oldVersion

      if (from < 1) {
        // Shops — the isolation boundary. Everything else carries a shopId.
        const shops = db.createObjectStore(STORES.shops, { keyPath: 'id' })
        shops.createIndex('createdAt', 'createdAt')

        const customers = db.createObjectStore(STORES.customers, { keyPath: 'id' })
        customers.createIndex('shopId', 'shopId')
        customers.createIndex('shopId_name', ['shopId', 'nameKey'])
        customers.createIndex('shopId_createdAt', ['shopId', 'createdAt'])

        const txns = db.createObjectStore(STORES.transactions, { keyPath: 'id' })
        txns.createIndex('shopId', 'shopId')
        txns.createIndex('shopId_at', ['shopId', 'at'])
        txns.createIndex('customerId_at', ['customerId', 'at'])
        // The unique index is what actually prevents double-writes. Checking
        // first and then inserting would race against a second tap.
        txns.createIndex('idempotencyKey', 'idempotencyKey', { unique: true })
        txns.createIndex('reversalOf', 'reversalOf')

        // Append-only. Nothing in the app ever deletes from here.
        const audit = db.createObjectStore(STORES.audit, { keyPath: 'id' })
        audit.createIndex('shopId_at', ['shopId', 'at'])
        audit.createIndex('entityId', 'entityId')

        db.createObjectStore(STORES.meta, { keyPath: 'key' })
      }

      if (from < 2) {
        // v2 — the outbox.
        //
        // Additive only: no existing store is touched, no row is rewritten and
        // nothing is dropped, so a ledger created by 2.0 or 3.0 opens in 4.0
        // with every transaction intact. An upgrade that had to rewrite
        // financial rows would be the most dangerous code in the app; this one
        // creates an empty store and stops.
        const outbox = db.createObjectStore(STORES.outbox, { keyPath: 'id' })
        outbox.createIndex('status', 'status')
        outbox.createIndex('shopId_status', ['shopId', 'status'])
        // Drained oldest-first, so a credit and the payment that follows it
        // reach the server in the order they happened.
        outbox.createIndex('createdAt', 'createdAt')
      }
    }

    req.onsuccess = () => {
      const db = req.result
      // If another tab opens a newer version, step aside rather than block it.
      db.onversionchange = () => { db.close(); dbPromise = null }
      resolve(db)
    }

    req.onerror = () => reject(new DbError('Could not open the database', 'open_failed', req.error))
    req.onblocked = () => reject(new DbError('Database is blocked by another tab', 'blocked'))
  })

  return dbPromise
}

/** For tests: forget the cached handle. */
export function resetDbCache () {
  dbPromise = null
}

/**
 * Run `fn` inside one IndexedDB transaction over `storeNames`.
 *
 * `fn` receives a helper object of promise-returning store operations and
 * must not await anything outside them — an IDB transaction auto-commits as
 * soon as its microtask queue drains, so an unrelated await kills it.
 *
 * The returned promise resolves only after the transaction actually commits,
 * which is what lets callers treat "resolved" as "durably written".
 */
export function withTransaction (storeNames, mode, fn) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const names = Array.isArray(storeNames) ? storeNames : [storeNames]
    let tx
    try {
      tx = db.transaction(names, mode)
    } catch (err) {
      reject(new DbError('Could not start a database transaction', 'tx_start_failed', err))
      return
    }

    let result
    let failed = null

    tx.oncomplete = () => {
      if (failed) reject(failed)
      else resolve(result)
    }
    tx.onerror = () => reject(normaliseError(tx.error))
    tx.onabort = () => reject(failed || normaliseError(tx.error) ||
      new DbError('Database transaction was aborted', 'tx_aborted'))

    const ctx = {}
    for (const name of names) ctx[name] = wrapStore(tx.objectStore(name))

    let maybePromise
    try {
      maybePromise = fn(ctx, tx)
    } catch (err) {
      failed = normaliseError(err)
      safeAbort(tx)
      return
    }

    Promise.resolve(maybePromise).then(
      (value) => { result = value },
      (err) => { failed = normaliseError(err); safeAbort(tx) }
    )
  }))
}

function safeAbort (tx) {
  try { tx.abort() } catch (_) { /* already finished */ }
}

function normaliseError (err) {
  if (!err) return null
  if (err instanceof DbError) return err
  // Domain errors thrown by the caller's own code pass through untouched —
  // wrapping them would hide the code the UI needs to explain the problem.
  if (err instanceof Error && !isDomException(err)) return err
  if (err?.name === 'ConstraintError') {
    return new DbError('A record with that key already exists', 'constraint', err)
  }
  if (err?.name === 'QuotaExceededError') {
    return new DbError('Device storage is full', 'quota_exceeded', err)
  }
  return new DbError(err.message || 'Database error', err.name || 'unknown', err)
}

/** Turn IDBRequest-based store methods into promises. */
function wrapStore (store) {
  const run = (req) => new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => { reject(normaliseError(req.error)); req.transaction?.abort?.() }
  })

  return {
    raw: store,
    get: (key) => run(store.get(key)),
    getAll: (query, count) => run(store.getAll(query, count)),
    add: (value) => run(store.add(value)),
    put: (value) => run(store.put(value)),
    delete: (key) => run(store.delete(key)),
    clear: () => run(store.clear()),
    count: (query) => run(store.count(query)),
    index: (name) => {
      const idx = store.index(name)
      return {
        raw: idx,
        get: (key) => run(idx.get(key)),
        getAll: (query, count) => run(idx.getAll(query, count)),
        count: (query) => run(idx.count(query))
      }
    }
  }
}

/* ------------------------------------------------------------------ *
 * Convenience reads
 * ------------------------------------------------------------------ */

export function getAll (storeName, query) {
  return withTransaction(storeName, 'readonly', (s) => s[storeName].getAll(query))
}

export function getOne (storeName, key) {
  return withTransaction(storeName, 'readonly', (s) => s[storeName].get(key))
}

export function getMeta (key, fallback = null) {
  return withTransaction(STORES.meta, 'readonly', (s) => s[STORES.meta].get(key))
    .then((row) => (row === undefined ? fallback : row.value))
}

export function setMeta (key, value) {
  return withTransaction(STORES.meta, 'readwrite', (s) =>
    s[STORES.meta].put({ key, value })
  )
}

/** Wipe every store. Only used by Settings → reset, and by tests. */
export function clearAll () {
  const names = Object.values(STORES)
  return withTransaction(names, 'readwrite', (s) =>
    Promise.all(names.map((n) => s[n].clear()))
  )
}

/** True for errors raised by IndexedDB itself rather than by caller code. */
function isDomException (err) {
  if (typeof DOMException !== 'undefined' && err instanceof DOMException) return true
  return ['ConstraintError', 'QuotaExceededError', 'AbortError', 'DataError',
    'TransactionInactiveError', 'NotFoundError', 'InvalidStateError',
    'VersionError', 'UnknownError'].includes(err?.name)
}
