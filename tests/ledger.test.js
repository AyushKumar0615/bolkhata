/**
 * Financial-correctness tests for the data layer.
 *
 * These are the ones that matter: if any of these fail, a shopkeeper's
 * balance is wrong, and the product is worse than the notebook it replaces.
 */

import 'fake-indexeddb/auto'
import { webcrypto } from 'node:crypto'
if (!globalThis.crypto) globalThis.crypto = webcrypto

const { toPaise, formatPaise, groupIndian, MoneyError } = await import('../src/data/money.js')
const { Ledger, signedTotal, oldestUnsettledCredit } = await import('../src/data/ledger.js')
const repo = await import('../src/data/repository.js')
const { ValidationError, TXN_TYPES } = repo
const { clearAll } = await import('../src/data/db.js')
const { exportBackup, restoreBackup, validateBackup, transactionsToCsv } = await import('../src/data/backup.js')
const { migrateLegacy } = await import('../src/data/migrate.js')
const { setPin, verifyPin, validatePin } = await import('../src/data/lock.js')

let pass = 0
let fail = 0
const failures = []

function check (label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) pass++
  else { fail++; failures.push(`  ${label}\n     expected ${JSON.stringify(expected)}\n     actual   ${JSON.stringify(actual)}`) }
}
function ok (label, cond, note = '') {
  if (cond) pass++
  else { fail++; failures.push(`  ${label}${note ? ' — ' + note : ''}`) }
}
async function throws (label, fn, code) {
  try { await fn(); fail++; failures.push(`  ${label} — expected a throw`) }
  catch (err) {
    if (code && err.code !== code) { fail++; failures.push(`  ${label} — expected code ${code}, got ${err.code}`) }
    else pass++
  }
}

const R = (rupees) => rupees * 100

console.log('\n  Bolkhata ledger tests\n  ' + '-'.repeat(52))

/* ================= money ================= */
check('toPaise(250)', toPaise(250), 25000)
check('toPaise("250")', toPaise('250'), 25000)
check('toPaise("₹2,500")', toPaise('₹2,500'), 250000)
check('toPaise(99.99)', toPaise(99.99), 9999)
await throws('zero rejected', async () => toPaise(0), 'amount_zero')
await throws('negative rejected', async () => toPaise(-5), 'amount_negative')
await throws('NaN rejected', async () => toPaise('abc'), 'amount_not_a_number')
await throws('absurd rejected', async () => toPaise(99999999), 'amount_too_large')
check('format whole', formatPaise(25000), '₹250')
check('format with paise', formatPaise(25050), '₹250.50')
check('indian grouping', groupIndian(1234567), '12,34,567')
// The reason paise are integers at all:
check('float drift avoided', signedTotal([
  { type: 'credit', amountPaise: toPaise(0.1) },
  { type: 'credit', amountPaise: toPaise(0.2) }
]), 30)

/* ================= setup ================= */
await clearAll()
const ledger = new Ledger()
await ledger.load()
const shop = await ledger.createShop({ name: 'Test Store', ownerName: 'Ayush', lang: 'hi-IN' })
ok('shop created', !!shop.id)

const ramesh = await ledger.addCustomer({ name: 'Ramesh ji', phone: '919876543210' })
const sunita = await ledger.addCustomer({ name: 'Sunita' })
ok('customers created', ledger.customers.length === 2)

// Same name again must not create a second record.
const again = await ledger.addCustomer({ name: 'ramesh  JI' })
check('duplicate name returns same customer', again.id, ramesh.id)
check('customer count unchanged', ledger.customers.length, 2)

/* ================= direction ================= */
await ledger.record({ customerId: ramesh.id, type: TXN_TYPES.CREDIT, amountPaise: R(250), idempotencyKey: 'k1' })
check('credit increases debt', ledger.balanceOf(ramesh.id), R(250))
await ledger.record({ customerId: ramesh.id, type: TXN_TYPES.PAYMENT, amountPaise: R(100), idempotencyKey: 'k2' })
check('payment decreases debt', ledger.balanceOf(ramesh.id), R(150))
await ledger.record({ customerId: ramesh.id, type: TXN_TYPES.PAYMENT, amountPaise: R(150), idempotencyKey: 'k3' })
check('settles to zero exactly', ledger.balanceOf(ramesh.id), 0)

/* ================= idempotency ================= */
const first = await ledger.record({ customerId: sunita.id, type: TXN_TYPES.CREDIT, amountPaise: R(500), idempotencyKey: 'dup-key' })
const second = await ledger.record({ customerId: sunita.id, type: TXN_TYPES.CREDIT, amountPaise: R(500), idempotencyKey: 'dup-key' })
check('second write flagged duplicate', second.duplicate, true)
check('same row returned', second.transaction.id, first.transaction.id)
check('balance charged once', ledger.balanceOf(sunita.id), R(500))
check('only one row stored', ledger.transactionsFor(sunita.id).length, 1)

// Concurrent double-submit of the same draft.
await Promise.all([
  ledger.record({ customerId: sunita.id, type: TXN_TYPES.CREDIT, amountPaise: R(75), idempotencyKey: 'race-key' }),
  ledger.record({ customerId: sunita.id, type: TXN_TYPES.CREDIT, amountPaise: R(75), idempotencyKey: 'race-key' })
])
check('race writes once', ledger.transactionsFor(sunita.id).filter((t) => t.amountPaise === R(75)).length, 1)
check('balance after race', ledger.balanceOf(sunita.id), R(575))

/* ================= near-duplicate warning ================= */
const similar = ledger.findRecentSimilar({ customerId: sunita.id, type: TXN_TYPES.CREDIT, amountPaise: R(75) })
ok('near-duplicate detected', !!similar)
ok('different amount not flagged', !ledger.findRecentSimilar({ customerId: sunita.id, type: TXN_TYPES.CREDIT, amountPaise: R(76) }))

/* ================= validation ================= */
await throws('zero amount rejected', () => ledger.record({ customerId: ramesh.id, type: TXN_TYPES.CREDIT, amountPaise: 0, idempotencyKey: 'v1' }), 'amount_zero')
await throws('negative rejected', () => ledger.record({ customerId: ramesh.id, type: TXN_TYPES.CREDIT, amountPaise: -100, idempotencyKey: 'v2' }), 'amount_zero')
await throws('float paise rejected', () => ledger.record({ customerId: ramesh.id, type: TXN_TYPES.CREDIT, amountPaise: 10.5, idempotencyKey: 'v3' }), 'amount_not_integer')
await throws('bad type rejected', () => ledger.record({ customerId: ramesh.id, type: 'gift', amountPaise: R(10), idempotencyKey: 'v4' }), 'type_invalid')
await throws('unknown customer rejected', () => ledger.record({ customerId: 'nope', type: TXN_TYPES.CREDIT, amountPaise: R(10), idempotencyKey: 'v5' }), 'customer_not_found')
await throws('missing idempotency key rejected', () => ledger.record({ customerId: ramesh.id, type: TXN_TYPES.CREDIT, amountPaise: R(10) }), 'idempotency_required')
check('no partial writes from failures', ledger.balanceOf(ramesh.id), 0)

/* ================= shop isolation ================= */
const otherShop = await repo.createShop({ name: 'Other Shop' })
await throws('cannot write across shops', () => repo.recordTransaction({
  shopId: otherShop.id, customerId: ramesh.id, type: TXN_TYPES.CREDIT,
  amountPaise: R(100), idempotencyKey: 'cross'
}), 'shop_mismatch')
const otherCustomers = await repo.listCustomers(otherShop.id)
check('other shop sees no customers', otherCustomers.length, 0)
const otherTxns = await repo.listTransactions(otherShop.id)
check('other shop sees no transactions', otherTxns.length, 0)

/* ================= reversal, not deletion ================= */
const toReverse = await ledger.record({ customerId: ramesh.id, type: TXN_TYPES.CREDIT, amountPaise: R(300), idempotencyKey: 'rev-src' })
check('balance before reversal', ledger.balanceOf(ramesh.id), R(300))
const rev = await ledger.reverse(toReverse.transaction.id, { reason: 'wrong customer', idempotencyKey: 'rev-1' })
check('balance back to zero', ledger.balanceOf(ramesh.id), 0)
ok('original still exists', !!ledger.transactions.find((t) => t.id === toReverse.transaction.id))
ok('original marked reversed', ledger.transactions.find((t) => t.id === toReverse.transaction.id).reversedBy === rev.reversal.id)
ok('reversal points back', rev.reversal.reversalOf === toReverse.transaction.id)
check('reversal is opposite type', rev.reversal.type, TXN_TYPES.PAYMENT)
const revAgain = await ledger.reverse(toReverse.transaction.id, { idempotencyKey: 'rev-2' })
check('reversing twice is a no-op', revAgain.duplicate, true)
check('balance still zero', ledger.balanceOf(ramesh.id), 0)
await throws('cannot reverse a reversal', () => ledger.reverse(rev.reversal.id, { idempotencyKey: 'rev-3' }), 'already_a_reversal')

/* ================= audit log ================= */
const audit = await repo.listAudit(shop.id, 500)
ok('audit records creation', audit.some((a) => a.action === 'customer.created'))
ok('audit records transactions', audit.some((a) => a.action === 'transaction.recorded'))
ok('audit records reversal', audit.some((a) => a.action === 'transaction.reversed'))
ok('audit keeps before and after', audit.find((a) => a.action === 'transaction.reversed')?.before?.reversedBy === null)
const auditCountBefore = audit.length
await throws('a rejected write', () => ledger.record({ customerId: ramesh.id, type: 'bad', amountPaise: R(1), idempotencyKey: 'v9' }))
const auditAfter = await repo.listAudit(shop.id, 500)
check('failed writes leave no audit trace', auditAfter.length, auditCountBefore)

/* ================= persistence across reload ================= */
const balanceBefore = ledger.balanceOf(sunita.id)
const reloaded = new Ledger()
await reloaded.load()
check('shop survives reload', reloaded.shop.id, shop.id)
check('balance survives reload', reloaded.balanceOf(sunita.id), balanceBefore)
check('transaction count survives', reloaded.transactions.length, ledger.transactions.length)

/* ================= ageing ================= */
const DAY = 86400000
const aged = await ledger.addCustomer({ name: 'Purana Customer' })
await ledger.record({ customerId: aged.id, type: TXN_TYPES.CREDIT, amountPaise: R(400), idempotencyKey: 'age1', at: Date.now() - 30 * DAY })
await ledger.record({ customerId: aged.id, type: TXN_TYPES.PAYMENT, amountPaise: R(400), idempotencyKey: 'age2', at: Date.now() - 28 * DAY })
await ledger.record({ customerId: aged.id, type: TXN_TYPES.CREDIT, amountPaise: R(200), idempotencyKey: 'age3', at: Date.now() - 10 * DAY })
const agedRow = ledger.withBalances().find((c) => c.id === aged.id)
check('ageing uses oldest UNSETTLED credit', agedRow.daysOverdue, 10)
ok('settled customer is not overdue', !ledger.overdue(7).some((c) => c.id === ramesh.id))
ok('aged customer is overdue', ledger.overdue(7).some((c) => c.id === aged.id))

check('FIFO settles oldest first', oldestUnsettledCredit([
  { type: 'credit', amountPaise: 100, at: 1 },
  { type: 'credit', amountPaise: 100, at: 2 },
  { type: 'payment', amountPaise: 100, at: 3 }
]), 2)

/* ================= day summary from real rows ================= */
const summary = ledger.daySummary()
const todayTxns = ledger.transactions.filter((t) => {
  const d = new Date(); d.setHours(0, 0, 0, 0)
  return t.at >= d.getTime()
})
const expectGiven = todayTxns.filter((t) => t.type === 'credit').reduce((s, t) => s + t.amountPaise, 0)
check('day summary matches rows', summary.givenPaise, expectGiven)
check('outstanding matches sum of positive balances', summary.outstandingPaise,
  ledger.withBalances().filter((c) => c.balancePaise > 0).reduce((s, c) => s + c.balancePaise, 0))

/* ================= backup round trip ================= */
const backup = await exportBackup(shop.id)
ok('backup validates', validateBackup(backup) === null)
check('backup has all transactions', backup.transactions.length, ledger.transactions.length)
ok('rejects foreign file', validateBackup({ format: 'something-else' }) !== null)
ok('rejects bad amount', validateBackup({
  format: 'bolkhata.backup', version: 1, customers: [],
  transactions: [{ amountPaise: -5, type: 'credit' }]
}) !== null)

const restoreResult = await restoreBackup(backup, { shopId: shop.id })
check('restoring same file adds nothing', restoreResult.added.transactions, 0)
check('balance unchanged after restore', ledger.balanceOf(sunita.id), balanceBefore)

await clearAll()
const fresh = new Ledger()
await fresh.load()
const freshShop = await fresh.createShop({ name: 'Restored Store' })
await restoreBackup(backup, { shopId: freshShop.id })
await fresh.load()
check('restore into empty shop brings customers', fresh.customers.length, backup.customers.length)
check('restore into empty shop brings transactions', fresh.transactions.length, backup.transactions.length)
const restoredSunita = fresh.customers.find((c) => c.name === 'Sunita')
check('restored balance matches', fresh.balanceOf(restoredSunita.id), balanceBefore)

/* ================= csv ================= */
const csv = transactionsToCsv(fresh.transactions, fresh.customers)
ok('csv has a header', csv.split('\n')[0].startsWith('Date,Time,Customer'))
ok('csv has a row per transaction', csv.split('\n').length === fresh.transactions.length + 1)

/* ================= legacy migration ================= */
await clearAll()
const m = new Ledger()
await m.load()
const mShop = await m.createShop({ name: 'Migrated Store' })
const legacy = {
  version: 1,
  lang: 'hi-IN',
  customers: [{ id: 'c1', name: 'Legacy Ramesh', phone: '919000000000', createdAt: Date.now() - 100 * DAY }],
  transactions: [
    { id: 't1', customerId: 'c1', type: 'credit', amount: 250, at: Date.now() - 5 * DAY, source: 'voice' },
    { id: 't2', customerId: 'c1', type: 'payment', amount: 100, at: Date.now() - 2 * DAY, source: 'manual' },
    { id: 't3', customerId: 'c1', type: 'credit', amount: 0, at: Date.now(), source: 'manual' },
    { id: 't4', customerId: 'missing', type: 'credit', amount: 50, at: Date.now(), source: 'manual' }
  ]
}
const migrated = await migrateLegacy(legacy, mShop.id)
check('migrated customers', migrated.customers, 1)
check('migrated only valid transactions', migrated.transactions, 2)
await m.load()
const legacyCustomer = m.customers[0]
check('rupees converted to paise', m.balanceOf(legacyCustomer.id), R(150))
const reMigrated = await migrateLegacy(legacy, mShop.id)
check('re-running migration adds nothing', reMigrated.transactions, 0)

/* ================= PIN lock ================= */
ok('rejects short pin', validatePin('123') !== null)
ok('rejects repeated digits', validatePin('1111') !== null)
ok('rejects sequence', validatePin('1234') !== null)
ok('accepts a real pin', validatePin('4719') === null)
await setPin('4719')
check('correct pin verifies', (await verifyPin('4719')).ok, true)
check('wrong pin rejected', (await verifyPin('9999')).ok, false)
check('correct pin still works after a failure', (await verifyPin('4719')).ok, true)

/* ================= report ================= */
console.log(`\n  ${pass} passed, ${fail} failed\n`)
if (failures.length) {
  console.log('  Failures:\n' + failures.join('\n') + '\n')
  process.exit(1)
}
process.exit(0)
