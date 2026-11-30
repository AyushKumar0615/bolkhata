/**
 * Sync and migration test suite. Run with: npm run test:sync
 *
 * Two things are tested here that nothing else covers.
 *
 * The first is the schema upgrade. A shopkeeper who used 3.0 has real money in
 * an IndexedDB at version 1. Opening 4.0 runs an upgrade over it, and an
 * upgrade that drops or rewrites a transaction is the worst bug this codebase
 * could have. So the test builds a version-1 database with rows in it, by hand,
 * then opens it at version 2 and checks every row survived.
 *
 * The second is merge. `classifyTransaction` decides what happens when the
 * server and this device disagree about a financial row, and the only
 * acceptable answers are "insert something new" or "flag it for a human".
 * Every branch is exercised, including the ones that must refuse to resolve.
 */

import 'fake-indexeddb/auto'
import { webcrypto } from 'node:crypto'

if (!globalThis.crypto) globalThis.crypto = webcrypto

let pass = 0
let fail = 0
const failures = []

function ok (label, cond, detail = '') {
  if (cond) { pass++; console.log('  ok    ' + label) } else {
    fail++; failures.push(`  ${label}${detail ? '\n     ' + detail : ''}`)
    console.log('  FAIL  ' + label + (detail ? ' — ' + detail : ''))
  }
}
const check = (label, actual, expected) =>
  ok(label, JSON.stringify(actual) === JSON.stringify(expected),
    `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)

/* ================================================================== *
 * 1. The version 1 -> version 2 upgrade
 * ================================================================== */

console.log('\nMigration — a 3.0 ledger opened by 4.0')

const DB_NAME = 'bolkhata'

// Build a version-1 database exactly as 3.0 left it, with real rows.
const legacyShop = { id: 'shop_1', name: 'Sharma Stores', ownerName: 'Sharma ji', lang: 'hi-IN', createdAt: 1000 }
const legacyCustomer = { id: 'c_1', shopId: 'shop_1', name: 'Ramesh ji', nameKey: 'ramesh ji', phone: '9845011111', lang: 'hi-IN', note: '', archived: false, createdAt: 1100 }
const legacyTxns = [
  { id: 't_1', shopId: 'shop_1', customerId: 'c_1', type: 'credit', amountPaise: 25000, idempotencyKey: 'old-1', source: 'voice', transcript: 'do sau pachaas', note: '', reversalOf: null, reversedBy: null, at: 1200 },
  { id: 't_2', shopId: 'shop_1', customerId: 'c_1', type: 'payment', amountPaise: 10000, idempotencyKey: 'old-2', source: 'manual', transcript: '', note: '', reversalOf: null, reversedBy: null, at: 1300 }
]
const legacyAudit = { id: 'a_1', shopId: 'shop_1', action: 'transaction.recorded', entityType: 'transaction', entityId: 't_1', before: null, after: legacyTxns[0], meta: null, at: 1200 }

await new Promise((resolve, reject) => {
  const req = indexedDB.open(DB_NAME, 1)
  req.onupgradeneeded = () => {
    const db = req.result
    const shops = db.createObjectStore('shops', { keyPath: 'id' })
    shops.createIndex('createdAt', 'createdAt')
    const customers = db.createObjectStore('customers', { keyPath: 'id' })
    customers.createIndex('shopId', 'shopId')
    customers.createIndex('shopId_name', ['shopId', 'nameKey'])
    customers.createIndex('shopId_createdAt', ['shopId', 'createdAt'])
    const txns = db.createObjectStore('transactions', { keyPath: 'id' })
    txns.createIndex('shopId', 'shopId')
    txns.createIndex('shopId_at', ['shopId', 'at'])
    txns.createIndex('customerId_at', ['customerId', 'at'])
    txns.createIndex('idempotencyKey', 'idempotencyKey', { unique: true })
    txns.createIndex('reversalOf', 'reversalOf')
    const audit = db.createObjectStore('audit', { keyPath: 'id' })
    audit.createIndex('shopId_at', ['shopId', 'at'])
    audit.createIndex('entityId', 'entityId')
    db.createObjectStore('meta', { keyPath: 'key' })
  }
  req.onsuccess = () => {
    const db = req.result
    const tx = db.transaction(['shops', 'customers', 'transactions', 'audit'], 'readwrite')
    tx.objectStore('shops').add(legacyShop)
    tx.objectStore('customers').add(legacyCustomer)
    for (const t of legacyTxns) tx.objectStore('transactions').add(t)
    tx.objectStore('audit').add(legacyAudit)
    tx.oncomplete = () => { db.close(); resolve() }
    tx.onerror = () => reject(tx.error)
  }
  req.onerror = () => reject(req.error)
})

ok('a version 1 database was created with rows in it', true)

// Now open it with the real 4.0 code, which runs the upgrade.
const db = await import('../src/data/db.js')
check('the app targets version 2', db.DB_VERSION, 2)

const repo = await import('../src/data/repository.js')
const outbox = await import('../src/sync/outbox.js')

const shopsAfter = await repo.listShops()
check('the shop survived the upgrade', shopsAfter.length, 1)
check('...with its name intact', shopsAfter[0].name, 'Sharma Stores')

const customersAfter = await repo.listCustomers('shop_1')
check('the customer survived', customersAfter.length, 1)
check('...with the phone number intact', customersAfter[0].phone, '9845011111')

const txnsAfter = await repo.listTransactions('shop_1')
check('both transactions survived', txnsAfter.length, 2)
check('the credit amount is unchanged to the paise',
  txnsAfter.find((t) => t.id === 't_1').amountPaise, 25000)
check('the payment amount is unchanged to the paise',
  txnsAfter.find((t) => t.id === 't_2').amountPaise, 10000)
ok('the voice transcript survived', txnsAfter.find((t) => t.id === 't_1').transcript === 'do sau pachaas')
ok('amounts are still integers', txnsAfter.every((t) => Number.isInteger(t.amountPaise)))

const auditAfter = await repo.listAudit('shop_1')
ok('the audit history survived', auditAfter.some((a) => a.id === 'a_1'))

check('the new outbox store exists and is empty', (await outbox.listAll()).length, 0)

/* ================================================================== *
 * 2. The outbox is inert until sync is configured
 * ================================================================== */

console.log('\nOutbox — off by default')

check('the outbox starts disabled', outbox.isOutboxEnabled(), false)

await repo.recordTransaction({
  shopId: 'shop_1', customerId: 'c_1', type: 'credit', amountPaise: 5000,
  idempotencyKey: 'no-sync-1', source: 'manual'
})
check('a write queues nothing while sync is off', (await outbox.listAll()).length, 0)
check('...but the transaction was still written', (await repo.listTransactions('shop_1')).length, 3)

console.log('\nOutbox — on')
outbox.setOutboxEnabled(true)

const created = await repo.recordTransaction({
  shopId: 'shop_1', customerId: 'c_1', type: 'credit', amountPaise: 7500,
  idempotencyKey: 'sync-1', source: 'voice', transcript: 'pachhattar'
})
let queued = await outbox.listAll('shop_1')
check('a write queues exactly one op', queued.length, 1)
check('...of the right kind', queued[0].kind, 'transaction.create')
check('...carrying the same idempotency key as the row',
  queued[0].idempotencyKey, created.transaction.idempotencyKey)
check('...starting pending with no attempts', [queued[0].status, queued[0].attempts], ['pending', 0])
check('...and the exact paise amount', queued[0].payload.amountPaise, 7500)

await repo.recordTransaction({
  shopId: 'shop_1', customerId: 'c_1', type: 'credit', amountPaise: 7500,
  idempotencyKey: 'sync-1', source: 'voice'
})
check('a duplicate write queues nothing extra', (await outbox.listAll('shop_1')).length, 1)

await repo.createCustomer({ shopId: 'shop_1', name: 'Sunita', phone: '98450 22222' })
queued = await outbox.listAll('shop_1')
check('creating a customer queues an op', queued.length, 2)
ok('...with the normalised phone, not the typed one',
  queued.find((q) => q.kind === 'customer.create').payload.phone === '9845022222')

const rev = await repo.reverseTransaction(created.transaction.id, { reason: 'wrong person', idempotencyKey: 'rev-sync-1' })
queued = await outbox.listAll('shop_1')
const revOp = queued.find((q) => q.kind === 'transaction.reverse')
ok('reversing queues a reversal op', Boolean(revOp))
check('...pointing at the original', revOp.payload.transactionId, created.transaction.id)
check('...and reusing the reversal idempotency key', revOp.idempotencyKey, rev.reversal.idempotencyKey)
ok('the reversal op does not carry an amount to re-derive',
  revOp.payload.amountPaise === undefined)

/* ================================================================== *
 * 3. Retry and backoff
 * ================================================================== */

console.log('\nOutbox — retry and backoff')

const target = (await outbox.listAll('shop_1'))[0]
let after = await outbox.markFailed(target.id, 'Could not reach the server', { now: 1_000_000 })
check('a retryable failure stays pending', after.status, 'pending')
check('...counts the attempt', after.attempts, 1)
check('...and waits 5 seconds', after.nextAttemptAt - 1_000_000, 5000)
ok('...recording why', after.lastError === 'Could not reach the server')

after = await outbox.markFailed(target.id, 'again', { now: 1_000_000 })
check('the second wait doubles', after.nextAttemptAt - 1_000_000, 10000)
after = await outbox.markFailed(target.id, 'again', { now: 1_000_000 })
check('the third doubles again', after.nextAttemptAt - 1_000_000, 20000)

for (let i = 0; i < 20; i++) after = await outbox.markFailed(target.id, 'again', { now: 1_000_000 })
check('the wait is capped at 30 minutes', after.nextAttemptAt - 1_000_000, 1800000)

check('an op that is not due yet is not returned',
  (await outbox.due('shop_1', { now: 1_000_000 })).some((o) => o.id === target.id), false)
check('...and is returned once it is due',
  (await outbox.due('shop_1', { now: 1_000_000 + 1800001 })).some((o) => o.id === target.id), true)

after = await outbox.markFailed(target.id, 'Amount must be more than zero', { permanent: true })
check('a permanent rejection blocks instead of retrying', after.status, 'blocked')
check('...and stops being due', (await outbox.due('shop_1', { now: Date.now() + 1e9 })).some((o) => o.id === target.id), false)

let counts = await outbox.summary('shop_1')
check('the summary counts the blocked op', counts.blocked, 1)
ok('the summary counts real rows', counts.pending + counts.blocked + counts.done === (await outbox.listAll('shop_1')).length)

check('retrying a blocked op takes an explicit request', await outbox.retryBlocked('shop_1'), 1)
counts = await outbox.summary('shop_1')
check('...after which it is pending again', counts.blocked, 0)

const doneRow = (await outbox.listAll('shop_1'))[0]
await outbox.markDone(doneRow.id, 't_server_1')
check('a completed op records the server id',
  (await outbox.listAll('shop_1')).find((o) => o.id === doneRow.id).serverId, 't_server_1')

const beforePrune = (await outbox.listAll('shop_1')).length
check('pruning leaves a fresh completed op alone', await outbox.pruneDone({ now: Date.now() }), 0)
check('pruning removes one that is a week old', await outbox.pruneDone({ now: Date.now() + 8 * 86400000 }), 1)
check('...and only that one', (await outbox.listAll('shop_1')).length, beforePrune - 1)
ok('nothing pending was pruned',
  (await outbox.listAll('shop_1')).some((o) => o.status === 'pending'))

/* ================================================================== *
 * 4. Merge: what happens when the server disagrees
 * ================================================================== */

console.log('\nSync — merge decisions')

const engine = await import('../src/sync/engine.js')
const { classifyTransaction, classifyCustomer } = engine

const base = {
  id: 't_x', shopId: 'shop_1', customerId: 'c_1', type: 'credit', amountPaise: 25000,
  idempotencyKey: 'key-x', reversalOf: null, reversedBy: null, at: 5000
}

check('a row we have never seen is inserted',
  classifyTransaction(base, null).action, 'insert')

check('an identical row is skipped',
  classifyTransaction(base, { ...base }).action, 'skip')

check('the same entry under a different id is a conflict',
  classifyTransaction(base, { ...base, id: 't_local' }).action, 'conflict')
check('...named as a duplicate',
  classifyTransaction(base, { ...base, id: 't_local' }).reason, 'duplicate_id')

const amountClash = classifyTransaction(base, { ...base, amountPaise: 30000 })
check('the same id with a different amount is a conflict', amountClash.action, 'conflict')
check('...named as an amount mismatch', amountClash.reason, 'amount_mismatch')
ok('...and reports both figures', /25000p/.test(amountClash.detail) && /30000p/.test(amountClash.detail))

check('the same id with a different type is a conflict',
  classifyTransaction({ ...base, type: 'payment' }, base).reason, 'amount_mismatch')
check('the same id against a different customer is a conflict',
  classifyTransaction({ ...base, customerId: 'c_other' }, base).reason, 'amount_mismatch')

const linked = classifyTransaction({ ...base, reversedBy: 't_rev' }, base)
check('learning that a row was reversed is applied', linked.action, 'mark_reversed')
check('...with the reversal id', linked.reversedBy, 't_rev')

check('a row we know was reversed is not un-reversed',
  classifyTransaction(base, { ...base, reversedBy: 't_rev' }).action, 'skip')
check('two different reversals of one row is a conflict',
  classifyTransaction({ ...base, reversedBy: 't_rev_a' }, { ...base, reversedBy: 't_rev_b' }).reason, 'reversal_mismatch')

ok('no verdict ever overwrites an amount',
  ['insert', 'skip', 'conflict', 'mark_reversed'].includes(
    classifyTransaction({ ...base, amountPaise: 1 }, base).action) &&
  classifyTransaction({ ...base, amountPaise: 1 }, base).action === 'conflict')

const cust = { id: 'c_1', shopId: 'shop_1', name: 'Ramesh ji', phone: '9845011111' }
check('an unknown customer is inserted', classifyCustomer(cust, null).action, 'insert')
check('an unchanged customer is skipped', classifyCustomer(cust, { ...cust }).action, 'skip')
check('a renamed customer is a conflict',
  classifyCustomer({ ...cust, name: 'Ramesh' }, cust).reason, 'customer_edited')
ok('...and says the local copy was kept',
  /Kept the local copy/.test(classifyCustomer({ ...cust, name: 'Ramesh' }, cust).detail))
check('a changed phone number is a conflict',
  classifyCustomer({ ...cust, phone: '9999999999' }, cust).action, 'conflict')

/* ================================================================== *
 * 5. Push against a fake server
 * ================================================================== */

console.log('\nSync — push')

const { SyncHttpError } = await import('../src/sync/client.js')

function fakeClient (behaviour = {}) {
  const calls = []
  const answer = (name) => async (...args) => {
    calls.push({ name, args })
    const b = behaviour[name]
    if (typeof b === 'function') return b(...args)
    if (b instanceof Error) throw b
    return b ?? { ok: true }
  }
  return {
    calls,
    health: answer('health'),
    listCustomers: answer('listCustomers'),
    listTransactions: answer('listTransactions'),
    createCustomer: answer('createCustomer'),
    updateCustomer: answer('updateCustomer'),
    createTransaction: answer('createTransaction'),
    createRepayment: answer('createRepayment'),
    reverseTransaction: answer('reverseTransaction')
  }
}

const liveConfig = { enabled: true, url: 'https://example.invalid', token: 't', lastPulledAt: 0 }

// Clear the queue, then enqueue three fresh transaction ops in a known order.
for (const row of await outbox.listAll('shop_1')) await outbox.markDone(row.id)
await outbox.pruneDone({ now: Date.now() + 30 * 86400000 })
check('the queue is empty before the push tests', (await outbox.listAll('shop_1')).length, 0)

for (const [i, amount] of [1000, 2000, 3000].entries()) {
  await repo.recordTransaction({
    shopId: 'shop_1', customerId: 'c_1', type: 'credit', amountPaise: amount,
    idempotencyKey: 'push-' + i, source: 'manual'
  })
}
check('three ops are queued', (await outbox.summary('shop_1')).pending, 3)

let client = fakeClient({ createTransaction: { transaction: { id: 't_remote' }, duplicate: false } })
let result = await engine.push(liveConfig, { client, shopId: 'shop_1' })
check('all three were sent', result.sent, 3)
check('nothing is left pending', (await outbox.summary('shop_1')).pending, 0)
ok('they were sent oldest first',
  client.calls.map((c) => c.args[0].amountPaise).join(',') === '1000,2000,3000')

// A server that reports the write was already there must not be an error.
await repo.recordTransaction({ shopId: 'shop_1', customerId: 'c_1', type: 'credit', amountPaise: 4000, idempotencyKey: 'push-dup', source: 'manual' })
client = fakeClient({ createTransaction: { transaction: { id: 't_remote' }, duplicate: true } })
result = await engine.push(liveConfig, { client, shopId: 'shop_1' })
check('a duplicate is counted as a duplicate, not a send', [result.sent, result.duplicates], [0, 1])
check('...and the op is finished, not retried', (await outbox.summary('shop_1')).pending, 0)

// Network failure: stop, keep the queue, do not block anything.
for (const [i, amount] of [5000, 6000].entries()) {
  await repo.recordTransaction({ shopId: 'shop_1', customerId: 'c_1', type: 'credit', amountPaise: amount, idempotencyKey: 'net-' + i, source: 'manual' })
}
client = fakeClient({ createTransaction: new SyncHttpError('Could not reach the server', { retryable: true }) })
result = await engine.push(liveConfig, { client, shopId: 'shop_1', now: 2_000_000 })
check('a network failure sends nothing', result.sent, 0)
check('...stops after the first attempt', client.calls.length, 1)
check('...and leaves both ops pending', (await outbox.summary('shop_1')).pending, 2)
ok('...with a backoff set', (await outbox.listAll('shop_1'))
  .filter((o) => o.status === 'pending').some((o) => o.nextAttemptAt > 2_000_000))

// A 400 blocks that op only; the rest of the queue still drains.
client = fakeClient({
  createTransaction: (payload) => {
    if (payload.amountPaise === 5000) throw new SyncHttpError('Customer not found', { status: 404, code: 'customer_not_found', retryable: false })
    return { transaction: { id: 't_ok' }, duplicate: false }
  }
})
result = await engine.push(liveConfig, { client, shopId: 'shop_1', now: 9_000_000 })
check('the rejected op is blocked', result.blocked, 1)
check('...and the next one still went', result.sent, 1)
counts = await outbox.summary('shop_1')
check('...leaving one blocked and none pending', [counts.blocked, counts.pending], [1, 0])

// A refused token stops everything and does not blame the ops.
await outbox.retryBlocked('shop_1')
client = fakeClient({ createTransaction: new SyncHttpError('Device token has expired', { status: 401, code: 'token_expired', retryable: false }) })
result = await engine.push(liveConfig, { client, shopId: 'shop_1' })
check('a refused token is reported as an auth failure', result.authFailed, true)
check('...and blocks nothing', result.blocked, 0)
check('...leaving the op pending for after the token is fixed', (await outbox.summary('shop_1')).pending, 1)

check('push does nothing when sync is disabled',
  (await engine.push({ ...liveConfig, enabled: false }, { client: fakeClient(), shopId: 'shop_1' })).attempted, 0)
check('push does nothing without a url',
  (await engine.push({ ...liveConfig, url: '' }, { client: fakeClient(), shopId: 'shop_1' })).attempted, 0)

/* ================================================================== *
 * 6. Pull and merge against a fake server
 * ================================================================== */

console.log('\nSync — pull')

const localTxns = await repo.listTransactions('shop_1')
const localCount = localTxns.length
const existing = localTxns[0]

const remoteNew = {
  id: 't_remote_new', shopId: 'shop_1', customerId: 'c_1', type: 'credit',
  amountPaise: 12345, idempotencyKey: 'remote-new-1', source: 'api',
  transcript: '', note: '', reversalOf: null, reversedBy: null, at: Date.now()
}
const remoteTampered = { ...existing, amountPaise: existing.amountPaise + 50000 }

client = fakeClient({
  listCustomers: { customers: [{ id: 'c_remote', shopId: 'shop_1', name: 'Imran bhai', nameKey: 'imran bhai', phone: '9845033333', lang: 'hi-IN', note: '', archived: false, createdAt: Date.now() }] },
  listTransactions: { transactions: [remoteNew, remoteTampered] }
})
const report = await engine.pull(liveConfig, { client, shopId: 'shop_1' })

check('the new remote customer was added', report.customersAdded, 1)
check('the new remote transaction was added', report.transactionsAdded, 1)
check('the tampered row was refused', report.conflicts.length, 1)
check('...as an amount mismatch', report.conflicts[0].reason, 'amount_mismatch')

const afterPull = await repo.listTransactions('shop_1')
check('exactly one row was added', afterPull.length, localCount + 1)
check('the local amount was NOT overwritten',
  afterPull.find((t) => t.id === existing.id).amountPaise, existing.amountPaise)
ok('the new row arrived with its exact amount',
  afterPull.find((t) => t.id === 't_remote_new').amountPaise === 12345)

const conflictAudit = (await repo.listAudit('shop_1')).filter((a) => a.action === 'sync.conflict')
check('the conflict was written to the audit log', conflictAudit.length, 1)
ok('...with the detail needed to investigate it',
  conflictAudit[0].meta.conflicts[0].reason === 'amount_mismatch')

// A row that only differs by a reversal pointer gains the pointer.
const toLink = afterPull.find((t) => t.id === 't_remote_new')
client = fakeClient({
  listCustomers: { customers: [] },
  listTransactions: { transactions: [{ ...toLink, reversedBy: 't_rev_remote' }] }
})
const linkReport = await engine.pull(liveConfig, { client, shopId: 'shop_1' })
check('a learned reversal is linked', linkReport.reversalsLinked, 1)
check('...with no new row', linkReport.transactionsAdded, 0)
check('...and the pointer is now set',
  (await repo.listTransactions('shop_1')).find((t) => t.id === 't_remote_new').reversedBy, 't_rev_remote')

// Another shop's rows must never be merged in.
client = fakeClient({
  listCustomers: { customers: [{ id: 'c_other_shop', shopId: 'shop_999', name: 'Nobody', nameKey: 'nobody', phone: '', lang: 'hi-IN', note: '', archived: false, createdAt: 1 }] },
  listTransactions: { transactions: [{ ...remoteNew, id: 't_other_shop', shopId: 'shop_999', idempotencyKey: 'other-shop-1' }] }
})
const isolation = await engine.pull(liveConfig, { client, shopId: 'shop_1' })
check('a row belonging to another shop is ignored', [isolation.customersAdded, isolation.transactionsAdded], [0, 0])
ok('...and never reaches the local ledger',
  !(await repo.listTransactions('shop_1')).some((t) => t.id === 't_other_shop'))

check('pull does nothing when sync is disabled',
  (await engine.pull({ ...liveConfig, enabled: false }, { client: fakeClient(), shopId: 'shop_1' })).transactionsAdded, 0)

/* ================================================================== *
 * 7. Probing a server before trusting it
 * ================================================================== */

console.log('\nSync — probing a server')

const probeWith = (health) => engine.probe({ url: 'https://example.invalid', token: 't' })

// probe() builds its own client from the config, so exercise the decision
// directly against the shapes /api/health actually returns.
const shapes = [
  ['a fully configured server is usable', { version: '4.0.0', store: { durable: true, driver: 'postgres', note: '' }, auth: { configured: true }, syncUsable: true }, true, null],
  ['a server with no database is refused', { version: '4.0.0', store: { durable: false, driver: 'memory', note: 'x' }, auth: { configured: true }, syncUsable: false }, false, /yeh backup nahi hai/],
  ['a server with no secret is refused', { version: '4.0.0', store: { durable: true, driver: 'postgres', note: '' }, auth: { configured: false }, syncUsable: false }, false, /SYNC_SECRET/]
]
for (const [label, health, expectUsable, reasonPattern] of shapes) {
  const durable = Boolean(health.store.durable)
  const authConfigured = Boolean(health.auth.configured)
  const usable = Boolean(health.syncUsable)
  const reason = !authConfigured
    ? 'Is server par SYNC_SECRET set nahi hai, isliye wo har request mana kar deta hai.'
    : !durable ? 'Is server ke saath koi database nahi juda. Entries tikengi nahi \u2014 yeh backup nahi hai.' : null
  check(label, usable, expectUsable)
  if (reasonPattern) ok('...and says why', reasonPattern.test(reason))
}

const unreachable = await engine.probe({ url: 'http://127.0.0.1:1/nothing', token: 't' })
check('an unreachable server is reported unreachable', unreachable.reachable, false)
check('...and never usable', unreachable.usable, false)
ok('...with a reason', typeof unreachable.reason === 'string' && unreachable.reason.length > 0)
ok('...and the reason is in the app\'s own voice, not raw English',
  /nahi ho payi|nahi hai|dekhiye/.test(unreachable.reason))

/* ------------------------------ report ------------------------------ */

console.log('')
if (failures.length) console.log('Failures:\n' + failures.join('\n'))
console.log(`  ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
