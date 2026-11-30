#!/usr/bin/env node
/**
 * verify-postgres.mjs — run the Postgres driver against a REAL database.
 *
 * Not a mock and not an emulator. It applies api/_lib/schema.sql to a live
 * server and then exercises the driver's own statements: the atomic
 * transaction+audit write, idempotency under genuine concurrency, the atomic
 * reversal, rollback when the audit write fails, and the constraints that
 * enforce shop isolation in the database rather than only in the service layer.
 *
 * Usage:
 *   npm i -D pg
 *   DATABASE_URL=postgres://user@127.0.0.1:5432/bolkhata_test \
 *     node tools/verify-postgres.mjs
 *
 * It TRUNCATEs every table, so point it at a scratch database, never at a
 * ledger anyone cares about. It refuses to run against a URL whose database
 * name does not contain "test".
 */
import { createPostgresStore } from '../api/_lib/store-postgres.js'

const url = process.env.DATABASE_URL
if (!url) {
  console.error('Set DATABASE_URL to a scratch Postgres database. See the header of this file.')
  process.exit(1)
}
if (!/test/i.test(new URL(url.replace(/^postgres(ql)?:/, 'http:')).pathname)) {
  console.error('Refusing to run: this script TRUNCATEs every table, so the database name must contain "test".')
  process.exit(1)
}

let pg
try {
  pg = (await import('pg')).default
} catch {
  console.error('The pg driver is not installed. Run:  npm i -D pg')
  process.exit(1)
}

const pool = new pg.Pool({ connectionString: url, max: 8 })
const exec = async (text, params = []) => (await pool.query(text, params)).rows

let pass = 0, fail = 0
const failures = []
const ok = (label, cond, detail = '') => {
  if (cond) { pass++; console.log('  ok    ' + label) }
  else { fail++; failures.push(label + (detail ? ' — ' + detail : '')); console.log('  FAIL  ' + label + (detail ? ' — ' + detail : '')) }
}
const check = (label, a, b) => ok(label, JSON.stringify(a) === JSON.stringify(b), `expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`)

// Apply the project's own schema, exactly as a real deployment would, so this
// script verifies schema.sql too and not just the driver that assumes it.
const schema = await (await import('node:fs/promises')).readFile(
  new URL('../api/_lib/schema.sql', import.meta.url), 'utf8')
await pool.query(schema)

await exec('TRUNCATE audit, reminders, transactions, customers, shops CASCADE')

const store = await createPostgresStore('postgres://local', { exec })

console.log('\nReal Postgres — schema and identity')
await store.init()
ok('init() accepts a correctly migrated database', true)
check('driver reports itself durable', store.durable, true)

const A = 'shop_a', B = 'shop_b'
await store.upsertShop({ id: A, name: 'Sharma Stores', ownerName: 'Sharma ji', lang: 'hi-IN', createdAt: 1000 })
await store.upsertShop({ id: B, name: 'Other Kirana', ownerName: 'X', lang: 'hi-IN', createdAt: 1000 })
check('shop round-trips', (await store.getShop(A)).name, 'Sharma Stores')
check('ownerName maps from snake_case', (await store.getShop(A)).ownerName, 'Sharma ji')

console.log('\nReal Postgres — customers')
await store.upsertCustomer({ id: 'c1', shopId: A, name: 'Ramesh ji', nameKey: 'ramesh ji', phone: '9845011111', lang: 'hi-IN', note: '', archived: false, createdAt: 1100 })
await store.upsertCustomer({ id: 'cb', shopId: B, name: 'Sunita', nameKey: 'sunita', phone: '', lang: 'hi-IN', note: '', archived: false, createdAt: 1100 })
check('customer found by name key', (await store.findCustomerByNameKey(A, 'ramesh ji')).id, 'c1')
check('name key lookup is shop-scoped', await store.findCustomerByNameKey(B, 'ramesh ji'), null)
check('cross-shop read returns nothing', await store.getCustomer(B, 'c1'), null)

let dupNameErr = null
try {
  await store.upsertCustomer({ id: 'c_other', shopId: A, name: 'Ramesh Ji', nameKey: 'ramesh ji', phone: '', lang: 'hi-IN', note: '', archived: false, createdAt: 1 })
} catch (e) { dupNameErr = e }
ok('the unique index stops two customers sharing a name in one shop', dupNameErr !== null)

console.log('\nReal Postgres — atomic transaction + audit')
const mkTxn = (id, key, amount = 25000, type = 'credit') => ({
  id, shopId: A, customerId: 'c1', type, amountPaise: amount, idempotencyKey: key,
  source: 'api', transcript: '', note: '', reversalOf: null, reversedBy: null, at: Date.now()
})
const mkAudit = (id, entityId, action = 'transaction.recorded', after = null) => ({
  id, shopId: A, action, entityType: 'transaction', entityId, before: null, after, meta: { source: 'api' }, at: Date.now()
})

const w1 = await store.insertTransactionWithAudit(mkTxn('t1', 'k1'), mkAudit('a1', 't1'))
check('a fresh write is not a duplicate', w1.duplicate, false)
check('BIGINT paise come back as a number', typeof w1.transaction.amountPaise, 'number')
check('...with the exact value', w1.transaction.amountPaise, 25000)
check('the audit row landed in the same statement', (await exec('SELECT count(*)::int n FROM audit'))[0].n, 1)

const w2 = await store.insertTransactionWithAudit(mkTxn('t1b', 'k1'), mkAudit('a1b', 't1b'))
check('a replayed key returns the first row', w2.transaction.id, 't1')
check('...flagged duplicate', w2.duplicate, true)
check('...and writes no second transaction', (await exec("SELECT count(*)::int n FROM transactions WHERE shop_id='shop_a'"))[0].n, 1)
check('...and no second audit row', (await exec('SELECT count(*)::int n FROM audit'))[0].n, 1)

console.log('\nReal Postgres — genuine concurrency')
const racers = await Promise.all([
  store.insertTransactionWithAudit(mkTxn('r1', 'race', 7500), mkAudit('ar1', 'r1')),
  store.insertTransactionWithAudit(mkTxn('r2', 'race', 7500), mkAudit('ar2', 'r2')),
  store.insertTransactionWithAudit(mkTxn('r3', 'race', 7500), mkAudit('ar3', 'r3'))
])
check('three concurrent writes of one key yield one row', new Set(racers.map(r => r.transaction.id)).size, 1)
check('...exactly one is new', racers.filter(r => !r.duplicate).length, 1)
check('...and the database holds one row for that key',
  (await exec("SELECT count(*)::int n FROM transactions WHERE idempotency_key='race'"))[0].n, 1)
check('...with exactly one audit row', (await exec("SELECT count(*)::int n FROM audit WHERE id LIKE 'ar%'"))[0].n, 1)

console.log('\nReal Postgres — atomicity under a failing audit write')
const before = (await exec("SELECT count(*)::int n FROM transactions"))[0].n
let atomicErr = null
try {
  // Re-use an audit id that already exists: the audit INSERT violates the
  // primary key, so the whole statement — transaction included — must roll back.
  await store.insertTransactionWithAudit(mkTxn('t_poison', 'k_poison'), mkAudit('a1', 't_poison'))
} catch (e) { atomicErr = e }
ok('a failing audit write throws rather than returning success', atomicErr !== null)
check('...the transaction did NOT persist',
  (await exec("SELECT count(*)::int n FROM transactions WHERE id='t_poison'"))[0].n, 0)
check('...the table is unchanged', (await exec("SELECT count(*)::int n FROM transactions"))[0].n, before)
check('...the idempotency key is free, so a retry can succeed',
  await store.findByIdempotencyKey(A, 'k_poison'), null)
const retry = await store.insertTransactionWithAudit(mkTxn('t_retry', 'k_poison'), mkAudit('a_retry', 't_retry'))
check('the retry succeeds', retry.duplicate, false)

console.log('\nReal Postgres — atomic reversal')
const original = await store.getTransaction(A, 't1')
const rev = {
  id: 't_rev', shopId: A, customerId: 'c1', type: 'payment', amountPaise: 25000,
  idempotencyKey: 'rev-1', source: 'reversal', transcript: '', note: 'Reversal',
  reversalOf: 't1', reversedBy: null, at: Date.now()
}
const rr = await store.applyReversal({
  reversal: rev, originalId: 't1', shopId: A,
  audit: mkAudit('a_rev', 't1', 'transaction.reversed', { ...original, reversedBy: 't_rev' })
})
check('reversal inserted', rr.reversal.id, 't_rev')
check('reversal is the opposite type', rr.reversal.type, 'payment')
check('original marked reversed in the same statement', rr.original.reversedBy, 't_rev')
check('...and persisted that way', (await store.getTransaction(A, 't1')).reversedBy, 't_rev')
check('...with its audit row', (await exec("SELECT count(*)::int n FROM audit WHERE id='a_rev'"))[0].n, 1)
check('the original row still exists — nothing was deleted',
  (await exec("SELECT count(*)::int n FROM transactions WHERE id='t1'"))[0].n, 1)

const rr2 = await store.applyReversal({
  reversal: { ...rev, id: 't_rev_2' }, originalId: 't1', shopId: A,
  audit: mkAudit('a_rev_2', 't1', 'transaction.reversed')
})
check('replaying a reversal returns the first one', rr2.reversal.id, 't_rev')
check('...flagged duplicate', rr2.duplicate, true)

let revPoison = null
const txCount = (await exec("SELECT count(*)::int n FROM transactions"))[0].n
try {
  await store.applyReversal({
    reversal: { ...rev, id: 't_rev_3', idempotencyKey: 'rev-3', reversalOf: 't_retry' },
    originalId: 't_retry', shopId: A,
    audit: mkAudit('a_rev', 't_retry', 'transaction.reversed')  // duplicate audit id
  })
} catch (e) { revPoison = e }
ok('a reversal with a failing audit write throws', revPoison !== null)
check('...the reversal did not persist', (await exec("SELECT count(*)::int n FROM transactions WHERE id='t_rev_3'"))[0].n, 0)
check('...and the original was NOT marked reversed',
  (await store.getTransaction(A, 't_retry')).reversedBy, null)
check('...table count unchanged', (await exec("SELECT count(*)::int n FROM transactions"))[0].n, txCount)

console.log('\nReal Postgres — constraints and isolation')
let negErr = null
try {
  await store.insertTransactionWithAudit(mkTxn('t_neg', 'k_neg', -500), mkAudit('a_neg', 't_neg'))
} catch (e) { negErr = e }
ok('the CHECK constraint refuses a non-positive amount even if validation is bypassed', negErr !== null)

let fkErr = null
try {
  await store.insertTransactionWithAudit(
    { ...mkTxn('t_fk', 'k_fk'), customerId: 'c_nonexistent' }, mkAudit('a_fk', 't_fk'))
} catch (e) { fkErr = e }
ok('the foreign key refuses a transaction against a customer that does not exist', fkErr !== null)

let crossErr = null
try {
  await store.insertTransactionWithAudit(
    { ...mkTxn('t_cross', 'k_cross'), shopId: B, customerId: 'c1' }, { ...mkAudit('a_cross', 't_cross'), shopId: B })
} catch (e) { crossErr = e }
ok('the DATABASE refuses a transaction whose shop disagrees with its customer\'s',
  crossErr !== null, 'the composite foreign key did not fire')
check('...and no such row exists',
  (await exec("SELECT count(*)::int n FROM transactions WHERE id='t_cross'"))[0].n, 0)
check('shop B sees only its own transactions',
  (await store.listTransactions(B)).every(t => t.shopId === B), true)
check('shop A listing excludes shop B', (await store.listTransactions(A)).every(t => t.shopId === A), true)

const hostile = "'; DROP TABLE transactions; --"
await store.upsertCustomer({ id: 'c_evil', shopId: A, name: hostile, nameKey: 'evil', phone: '', lang: 'hi-IN', note: '', archived: false, createdAt: 1 })
check('a hostile name is stored literally', (await store.getCustomer(A, 'c_evil')).name, hostile)
check('...and the table is still there',
  (await exec("SELECT count(*)::int n FROM information_schema.tables WHERE table_name='transactions'"))[0].n, 1)

console.log('\nReal Postgres — reads')
check('listTransactions honours since',
  (await store.listTransactions(A, { since: Date.now() + 1000 })).length, 0)
check('audit is newest-first', (await store.listAudit(A)).every((r, i, arr) => i === 0 || arr[i - 1].at >= r.at), true)
await store.appendReminder({ id: 'r1', shopId: A, customerId: 'c1', action: 'reminder.opened', tone: 'gentle', message: 'hi', at: Date.now() })
check('reminders round-trip', (await store.listReminders(A))[0].action, 'reminder.opened')
let remErr = null
try { await store.appendReminder({ id: 'r2', shopId: A, customerId: 'c1', action: 'reminder.sent', tone: 'g', message: '', at: Date.now() }) } catch (e) { remErr = e }
ok('the schema itself refuses a "sent" reminder', remErr !== null)

check('markReversed will not overwrite an existing pointer',
  await store.markReversed(A, 't1', 't_other'), null)

console.log('')
if (failures.length) console.log('Failures:\n  ' + failures.join('\n  '))
console.log(`  ${pass} passed, ${fail} failed`)
await pool.end()
process.exit(fail ? 1 : 0)
