/**
 * store.js — the server's storage port.
 *
 * The browser has `src/data/repository.js` as its storage boundary. This is the
 * same idea on the server: everything above it talks shops, customers and
 * transactions, and nothing above it knows whether the rows are in Postgres, in
 * a process-local Map, or somewhere not yet written.
 *
 * A driver implements the methods listed in `STORE_PORT` below. Two exist:
 *
 *   memory   — a Map per deployment instance. Honest about itself:
 *              `durable: false`. It is what makes the API runnable and
 *              testable with nothing provisioned, and it is NOT a database:
 *              a serverless instance can vanish between two requests.
 *   postgres — selected when `DATABASE_URL` is set. Real durability.
 *
 * Selection is by environment, never by request, so a caller cannot ask to be
 * written somewhere else.
 */

export const STORE_PORT = Object.freeze([
  'init',
  'getShop', 'upsertShop',
  'getCustomer', 'listCustomers', 'upsertCustomer', 'findCustomerByNameKey',
  'listTransactions', 'getTransaction', 'findByIdempotencyKey',
  'insertTransaction', 'markReversed',
  // The two financial writes. Each persists its row AND its audit entry as one
  // indivisible operation: a driver that cannot do that cannot implement the
  // port, which is the point of listing them here rather than leaving it to
  // each driver's conscience.
  'insertTransactionWithAudit', 'applyReversal',
  'appendAudit', 'listAudit',
  'appendReminder', 'listReminders'
])

/** Throws unless `driver` implements every method of the port. */
export function assertImplementsPort (driver) {
  const missing = STORE_PORT.filter((m) => typeof driver?.[m] !== 'function')
  if (missing.length) {
    throw new Error(`Store driver "${driver?.name || 'unknown'}" is missing: ${missing.join(', ')}`)
  }
  return driver
}

let cached = null

/**
 * Resolve the configured store, once per instance.
 *
 * `init()` is awaited here rather than lazily inside each method, so a
 * misconfigured database fails on the first request with a clear error instead
 * of halfway through a write.
 */
export async function getStore ({ force = false } = {}) {
  if (cached && !force) return cached

  const url = process.env.DATABASE_URL
  const driver = url
    ? await (await import('./store-postgres.js')).createPostgresStore(url)
    : (await import('./store-memory.js')).createMemoryStore()

  assertImplementsPort(driver)
  await driver.init()
  cached = driver
  return cached
}

/** For tests: drop the cached driver so the next call re-reads the env. */
export function resetStoreCache () {
  cached = null
}

/** What `/api/health` reports. Says plainly when nothing durable is attached. */
export async function describeStore () {
  try {
    const store = await getStore()
    return {
      driver: store.name,
      durable: Boolean(store.durable),
      note: store.durable
        ? 'Rows are written to a database.'
        : 'No database is configured. Rows live in one server instance’s memory and are lost when it recycles. This is not multi-device sync.'
    }
  } catch (err) {
    return { driver: 'unavailable', durable: false, note: `Store could not be opened: ${err.message}` }
  }
}
