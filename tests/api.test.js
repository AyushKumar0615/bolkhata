/**
 * API test suite. Run with: npm run test:api
 *
 * These drive the real exported handlers from `api/` through a fake req/res
 * pair, so what is tested is the same code Vercel invokes: the same auth
 * middleware, the same central error mapping, the same service layer, the same
 * shared validation module the browser uses.
 *
 * The things worth proving here are the ones a plausible-looking API gets
 * wrong: that an unconfigured deployment is closed rather than open, that a
 * token for one shop cannot reach another shop's rows even when the body says
 * otherwise, that a replayed write returns the first row instead of writing a
 * second, and that the reminder log has no way to claim a message was sent.
 */

import { Readable } from 'node:stream'

/* ------------------------------ harness ------------------------------ */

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

/** Build a fake Node req/res, invoke a handler, return { status, body }. */
async function call (route, { method = 'GET', url = '/api/x', body, token, headers = {}, raw } = {}) {
  const payload = raw !== undefined ? raw : (body === undefined ? null : JSON.stringify(body))
  const req = payload !== null
    ? Object.assign(Readable.from([payload]), { method, url })
    : Object.assign(new Readable({ read () { this.push(null) } }), { method, url })

  req.headers = {
    'content-type': 'application/json',
    ...(token ? { authorization: 'Bearer ' + token } : {}),
    ...headers
  }
  req.query = Object.fromEntries(new URL(url, 'http://local').searchParams)

  let chunks = ''
  const res = {
    writableEnded: false,
    headers: {},
    statusCode: 200,
    setHeader (k, v) { this.headers[k.toLowerCase()] = v },
    end (c) { if (c) chunks += c; this.writableEnded = true }
  }

  await route(req, res)
  return { status: res.statusCode, headers: res.headers, body: chunks ? JSON.parse(chunks) : null }
}
const mk = (route, opts) => call(route, opts)

/* --------------------- 1. closed until configured --------------------- */

console.log('\nAPI — unconfigured deployment')
delete process.env.SYNC_SECRET
delete process.env.DATABASE_URL

{
  const { resetStoreCache } = await import('../api/_lib/store.js')
  resetStoreCache()

  const health = (await import('../api/health.js')).default
  const customers = (await import('../api/customers.js')).default

  const h = await call(health, { url: '/api/health' })
  check('health answers without a token', h.status, 200)
  check('health reports auth unconfigured', h.body.auth.configured, false)
  check('health reports the store is not durable', h.body.store.durable, false)
  check('health refuses to call sync usable', h.body.syncUsable, false)
  ok('health names the memory driver honestly', h.body.store.driver === 'memory')
  ok('health explains what memory means', /lost when it recycles/i.test(h.body.store.note))

  const c = await call(customers, { url: '/api/customers' })
  check('customers refuse without a secret', c.status, 503)
  check('...with sync_not_configured', c.body.error.code, 'sync_not_configured')
}

/* ------------------------- 2. token handling ------------------------- */

console.log('\nAPI — device tokens')
process.env.SYNC_SECRET = 'test-secret-that-is-at-least-32-chars-long'

const { issueToken, verifyToken, isAuthConfigured } = await import('../api/_lib/auth.js')
const { resetStoreCache, getStore, assertImplementsPort, STORE_PORT } = await import('../api/_lib/store.js')
resetStoreCache()

const SHOP_A = 'shop_aaa'
const SHOP_B = 'shop_bbb'
const tokenA = issueToken(SHOP_A)
const tokenB = issueToken(SHOP_B)

ok('auth reports configured once a secret is set', isAuthConfigured())
check('a valid token names its shop', verifyToken(tokenA).shopId, SHOP_A)

const expect = (label, fn, code) => {
  try { fn(); ok(label, false, 'did not throw') } catch (e) { check(label, e.code, code) }
}
expect('no token rejected', () => verifyToken(null), 'token_missing')
expect('garbage rejected', () => verifyToken('nonsense'), 'token_malformed')
expect('tampered shop rejected', () => verifyToken('shop_evil.' + tokenA.split('.').slice(1).join('.')), 'token_invalid')
expect('tampered signature rejected', () => verifyToken(tokenA.slice(0, -4) + 'aaaa'), 'token_invalid')
expect('expired token rejected', () => verifyToken(issueToken(SHOP_A, { ttlDays: -1 })), 'token_expired')
check('a token carries its issue time', typeof verifyToken(tokenA).issuedAt, 'number')
check('a fresh token is not stale', verifyToken(tokenA).stale, false)
expect('a shop id containing a dot is refused at mint time',
  () => issueToken('shop.evil'), 'shop_id_invalid')

/* --- staged rotation --- */
{
  const OLD = 'old-secret-that-is-at-least-32-chars-long'
  const NEW = 'new-secret-that-is-at-least-32-chars-long'
  const real = process.env.SYNC_SECRET

  process.env.SYNC_SECRET = OLD
  const oldToken = issueToken(SHOP_A)
  check('a token works under the secret that signed it', verifyToken(oldToken).shopId, SHOP_A)

  // A flag-day rotation: replace the secret and every device is locked out.
  process.env.SYNC_SECRET = NEW
  delete process.env.SYNC_SECRET_PREVIOUS
  expect('replacing the secret outright invalidates existing tokens',
    () => verifyToken(oldToken), 'token_invalid')

  // The staged rotation keeps them working.
  process.env.SYNC_SECRET_PREVIOUS = OLD
  const claim = verifyToken(oldToken)
  check('with SYNC_SECRET_PREVIOUS set, the old token still works', claim.shopId, SHOP_A)
  check('...and is reported stale so the device can be re-enrolled', claim.stale, true)

  const newToken = issueToken(SHOP_A)
  check('a token minted during rotation uses the new secret', verifyToken(newToken).stale, false)

  // Finishing the rotation.
  delete process.env.SYNC_SECRET_PREVIOUS
  check('the re-minted token survives removing the old secret', verifyToken(newToken).shopId, SHOP_A)
  expect('...and the old one finally stops', () => verifyToken(oldToken), 'token_invalid')

  const { describeAuth } = await import('../api/_lib/auth.js')
  check('health reports no rotation in progress', describeAuth().rotating, false)
  process.env.SYNC_SECRET_PREVIOUS = OLD
  check('health reports a rotation in progress', describeAuth().rotating, true)
  ok('...and says what to do about it', /Re-enrol devices/.test(describeAuth().note))
  delete process.env.SYNC_SECRET_PREVIOUS

  /* --- revocation without rotating the secret --- */
  const victim = issueToken(SHOP_A, { now: Date.now() - 60_000 })
  check('a token issued a minute ago works', verifyToken(victim).shopId, SHOP_A)
  process.env.SYNC_TOKENS_VALID_FROM = String(Date.now() - 1000)
  expect('...and is revoked by moving the cutoff past it',
    () => verifyToken(victim), 'token_revoked')
  const reissued = issueToken(SHOP_A)
  check('a token minted after the cutoff still works', verifyToken(reissued).shopId, SHOP_A)
  ok('health reports the revocation cutoff', (await import('../api/_lib/auth.js')).describeAuth().revokedBefore !== null)
  delete process.env.SYNC_TOKENS_VALID_FROM

  process.env.SYNC_SECRET = real
}

ok('a short secret is treated as no secret', (() => {
  const real = process.env.SYNC_SECRET
  process.env.SYNC_SECRET = 'tooshort'
  const closed = !isAuthConfigured()
  process.env.SYNC_SECRET = real
  return closed
})())

/* ------------------------- 3. customers ------------------------- */

console.log('\nAPI — customers')
const customersRoute = (await import('../api/customers.js')).default
const txnRoute = (await import('../api/transactions.js')).default
const repayRoute = (await import('../api/repayments.js')).default
const analyticsRoute = (await import('../api/analytics.js')).default
const remindersRoute = (await import('../api/reminders.js')).default

const store = await getStore()
await store.upsertShop({ id: SHOP_A, name: 'A Kirana', ownerName: 'A', lang: 'hi-IN', createdAt: Date.now() })
await store.upsertShop({ id: SHOP_B, name: 'B Kirana', ownerName: 'B', lang: 'hi-IN', createdAt: Date.now() })

let r = await mk(customersRoute, { method: 'POST', url: '/api/customers', token: tokenA, body: { name: '  Ramesh ji  ', phone: '+91 98450-11111' } })
check('customer created', r.status, 200)
check('name trimmed', r.body.customer.name, 'Ramesh ji')
check('phone normalised', r.body.customer.phone, '+919845011111')
check('customer scoped to the token shop', r.body.customer.shopId, SHOP_A)
const rameshA = r.body.customer.id

r = await mk(customersRoute, { method: 'POST', url: '/api/customers', token: tokenA, body: { name: 'ramesh  JI' } })
check('same normalised name returns the same record', r.body.customer.id, rameshA)
check('...and says so', r.body.duplicate, true)

r = await mk(customersRoute, { method: 'POST', url: '/api/customers', token: tokenA, body: { name: '   ' } })
check('empty name rejected', r.status, 400)
check('...with the client error code', r.body.error.code, 'name_required')

r = await mk(customersRoute, { method: 'POST', url: '/api/customers', token: tokenA, body: { name: 'x'.repeat(81) } })
check('over-long name rejected', r.body.error.code, 'name_too_long')

r = await mk(customersRoute, { method: 'GET', url: '/api/customers', token: tokenB })
check('shop B sees none of shop A customers', r.body.customers.length, 0)

r = await mk(customersRoute, { method: 'POST', url: '/api/customers', token: tokenB, body: { name: 'Sunita' } })
const sunitaB = r.body.customer.id

r = await mk(customersRoute, { method: 'PATCH', url: '/api/customers?id=' + rameshA, token: tokenB, body: { name: 'Hijacked' } })
check('shop B cannot patch a shop A customer', r.status, 404)

r = await mk(customersRoute, { method: 'PATCH', url: '/api/customers?id=' + rameshA, token: tokenA, body: { phone: '98450 22222', shopId: SHOP_B, id: 'spoofed' } })
check('patch applies', r.body.customer.phone, '9845022222')
check('patch cannot move a customer between shops', r.body.customer.shopId, SHOP_A)
check('patch cannot change the id', r.body.customer.id, rameshA)

/* ------------------------- 4. transactions ------------------------- */

console.log('\nAPI — transactions')

const txn = (token, body) => mk(txnRoute, { method: 'POST', url: '/api/transactions', token, body })

r = await txn(tokenA, { customerId: rameshA, type: 'credit', amountPaise: 25000, idempotencyKey: 'k-1' })
check('credit recorded', r.status, 201)
check('stored as integer paise', r.body.transaction.amountPaise, 25000)
check('shop stamped from the token', r.body.transaction.shopId, SHOP_A)
const firstTxn = r.body.transaction.id

r = await txn(tokenA, { customerId: rameshA, type: 'credit', amountPaise: 25000, idempotencyKey: 'k-1' })
check('replay returns 200 not 201', r.status, 200)
check('replay is flagged a duplicate', r.body.duplicate, true)
check('replay returns the original row', r.body.transaction.id, firstTxn)

const concurrent = await Promise.all([
  txn(tokenA, { customerId: rameshA, type: 'credit', amountPaise: 7500, idempotencyKey: 'race' }),
  txn(tokenA, { customerId: rameshA, type: 'credit', amountPaise: 7500, idempotencyKey: 'race' })
])
check('two concurrent writes produce one row',
  new Set(concurrent.map((x) => x.body.transaction.id)).size, 1)
ok('exactly one of them is marked new',
  concurrent.filter((x) => x.body.duplicate === false).length === 1)

for (const [label, body, code] of [
  ['zero rejected', { customerId: rameshA, type: 'credit', amountPaise: 0, idempotencyKey: 'v1' }, 'amount_zero'],
  ['negative rejected', { customerId: rameshA, type: 'credit', amountPaise: -500, idempotencyKey: 'v2' }, 'amount_zero'],
  ['float paise rejected', { customerId: rameshA, type: 'credit', amountPaise: 10.5, idempotencyKey: 'v3' }, 'amount_not_integer'],
  ['NaN rejected', { customerId: rameshA, type: 'credit', amountPaise: null, idempotencyKey: 'v4' }, 'amount_not_integer'],
  ['absurd amount rejected', { customerId: rameshA, type: 'credit', amountPaise: 1e15, idempotencyKey: 'v5' }, 'amount_too_large'],
  ['unknown type rejected', { customerId: rameshA, type: 'gift', amountPaise: 100, idempotencyKey: 'v6' }, 'type_invalid'],
  ['missing idempotency key rejected', { customerId: rameshA, type: 'credit', amountPaise: 100 }, 'idempotency_required'],
  ['missing customer rejected', { type: 'credit', amountPaise: 100, idempotencyKey: 'v7' }, 'customer_required'],
  ['unknown customer rejected', { customerId: 'c_nope', type: 'credit', amountPaise: 100, idempotencyKey: 'v8' }, 'customer_not_found']
]) {
  const res = await txn(tokenA, body)
  check(label, res.body.error.code, code)
}

r = await txn(tokenB, { customerId: rameshA, type: 'credit', amountPaise: 5000, idempotencyKey: 'cross-1' })
check('shop B cannot write against a shop A customer', r.status, 404)
check('...and is told only that it does not exist', r.body.error.code, 'customer_not_found')

r = await txn(tokenB, { shopId: SHOP_A, customerId: sunitaB, type: 'credit', amountPaise: 5000, idempotencyKey: 'cross-2' })
check('a shopId in the body is ignored', r.body.transaction.shopId, SHOP_B)

r = await mk(txnRoute, { method: 'GET', url: '/api/transactions', token: tokenB })
check('shop B ledger holds only its own rows', r.body.transactions.every((t) => t.shopId === SHOP_B), true)

/* ------------------- 5. repayments and reversal ------------------- */

console.log('\nAPI — repayments and reversal')

r = await mk(repayRoute, { method: 'POST', url: '/api/repayments', token: tokenA, body: { customerId: rameshA, amountPaise: 10000, idempotencyKey: 'p-1' } })
check('repayment recorded as a payment', r.body.transaction.type, 'payment')

r = await mk(repayRoute, { method: 'POST', url: '/api/repayments', token: tokenA, body: { customerId: rameshA, type: 'credit', amountPaise: 10000, idempotencyKey: 'p-2' } })
check('repayments endpoint refuses to write credit', r.body.error.code, 'type_invalid')

r = await mk(repayRoute, { method: 'POST', url: '/api/repayments?reverse=' + firstTxn, token: tokenA, body: { reason: 'wrong customer', idempotencyKey: 'rev-1' } })
check('reversal created', r.status, 201)
check('reversal is the opposite type', r.body.reversal.type, 'payment')
check('reversal matches the amount', r.body.reversal.amountPaise, 25000)
check('reversal points at the original', r.body.reversal.reversalOf, firstTxn)
check('original is kept and marked', r.body.original.reversedBy, r.body.reversal.id)

r = await mk(repayRoute, { method: 'POST', url: '/api/repayments?reverse=' + firstTxn, token: tokenA, body: { idempotencyKey: 'rev-2' } })
check('reversing twice returns the first reversal', r.body.duplicate, true)

r = await mk(repayRoute, { method: 'POST', url: '/api/repayments?reverse=' + firstTxn, token: tokenB, body: { idempotencyKey: 'rev-3' } })
check('shop B cannot reverse a shop A row', r.status, 404)

const afterRows = (await mk(txnRoute, { method: 'GET', url: '/api/transactions', token: tokenA })).body.transactions
ok('the reversed original still exists', afterRows.some((t) => t.id === firstTxn))
check('nothing was deleted', afterRows.filter((t) => t.id === firstTxn).length, 1)

const audit = await store.listAudit(SHOP_A)
ok('audit recorded the reversal', audit.some((a) => a.action === 'transaction.reversed'))
ok('audit recorded the customer creation', audit.some((a) => a.action === 'customer.created'))
ok('audit rows carry only this shop', audit.every((a) => a.shopId === SHOP_A))
ok('no audit row was written for a rejected write',
  !audit.some((a) => a.after && a.after.idempotencyKey === 'v1'))

/* ------------------------- 6. analytics ------------------------- */

console.log('\nAPI — analytics')

const P = await import('../shared/projections.js')
r = await mk(analyticsRoute, { method: 'GET', url: '/api/analytics?days=30&series=7', token: tokenA })
check('analytics answers', r.status, 200)

const custA = await store.listCustomers(SHOP_A)
const txnsA = await store.listTransactions(SHOP_A)
const expectedOutstanding = P.outstandingPaise(P.withBalances(custA, txnsA))

check('outstanding matches the shared projection', r.body.totals.outstandingPaise, expectedOutstanding)
check('series length honours the query', r.body.series.length, 7)
check('customer count is the real count', r.body.totals.customers, custA.length)
check('transaction count is the real count', r.body.totals.transactions, txnsA.length)
ok('ageing buckets are JSON-safe', r.body.ageing.every((b) => b.max === null || Number.isFinite(b.max)))
ok('the open-ended bucket is explicit about it', r.body.ageing.at(-1).max === null)
check('today totals match the projection',
  r.body.today.givenPaise, P.daySummary(custA, txnsA).givenPaise)

r = await mk(analyticsRoute, { method: 'GET', url: '/api/analytics?series=9999', token: tokenA })
check('series is clamped, not trusted', r.body.series.length, 90)
r = await mk(analyticsRoute, { method: 'GET', url: '/api/analytics?days=abc', token: tokenA })
check('a nonsense window falls back to the default', r.body.collection.days, 30)

const bAnalytics = (await mk(analyticsRoute, { method: 'GET', url: '/api/analytics', token: tokenB })).body
check('shop B analytics count only shop B customers', bAnalytics.totals.customers, 1)

/* ------------------------- 7. reminders ------------------------- */

console.log('\nAPI — reminders')

r = await mk(remindersRoute, { method: 'POST', url: '/api/reminders', token: tokenA, body: { action: 'reminder.opened', customerId: rameshA, message: 'Namaste' } })
check('opening a reminder is recorded', r.status, 201)
check('...with the action as given', r.body.reminder.action, 'reminder.opened')

r = await mk(remindersRoute, { method: 'POST', url: '/api/reminders', token: tokenA, body: { action: 'reminder.sent', customerId: rameshA } })
check('there is no way to claim a message was sent', r.body.error.code, 'action_invalid')
ok('the refusal explains why', /cannot observe delivery/i.test(r.body.error.message))

r = await mk(remindersRoute, { method: 'POST', url: '/api/reminders', token: tokenA, body: { action: 'reminder.delivered', customerId: rameshA } })
check('nor delivered', r.body.error.code, 'action_invalid')

r = await mk(remindersRoute, { method: 'GET', url: '/api/reminders', token: tokenA })
check('the log states it does not send', r.body.delivery.sends, false)
check('the log names the handoff', r.body.delivery.channel, 'whatsapp-handoff')
ok('no reminder row carries a delivery claim',
  r.body.reminders.every((x) => !('sent' in x) && !('delivered' in x)))

r = await mk(remindersRoute, { method: 'POST', url: '/api/reminders', token: tokenB, body: { action: 'reminder.opened', customerId: rameshA } })
check('shop B cannot log against a shop A customer', r.status, 404)

/* ------------------------- 8. HTTP behaviour ------------------------- */

console.log('\nAPI — HTTP behaviour')

r = await mk(txnRoute, { method: 'DELETE', url: '/api/transactions', token: tokenA })
check('DELETE is not allowed', r.status, 405)
ok('405 names the allowed methods', /POST/.test(r.headers.allow || ''))
ok('no endpoint accepts DELETE', !/DELETE/.test(r.headers.allow || ''))

r = await mk(txnRoute, { method: 'OPTIONS', url: '/api/transactions', token: tokenA })
check('OPTIONS is answered', r.status, 204)

r = await mk(txnRoute, { method: 'POST', url: '/api/transactions', token: tokenA, raw: '' })
check('an empty body is a clean 400', r.status, 400)

r = await mk(txnRoute, { method: 'POST', url: '/api/transactions', token: tokenA, raw: '{not json' })
check('malformed JSON is rejected cleanly', r.body.error.code, 'body_invalid_json')

r = await mk(txnRoute, { method: 'POST', url: '/api/transactions', token: tokenA, raw: '[1,2,3]' })
check('a JSON array body is rejected', r.body.error.code, 'body_not_object')

r = await mk(customersRoute, { method: 'GET', url: '/api/customers', token: tokenA })
check('ledger responses are never cached', r.headers['cache-control'], 'no-store')
ok('no wildcard CORS header is set', r.headers['access-control-allow-origin'] === undefined)
check('responses declare their type', r.headers['x-content-type-options'], 'nosniff')

{
  // An endpoint that throws something unexpected must not leak it.
  const { errorResponse } = await import('../api/_lib/http.js')
  const mapped = errorResponse(new Error('connect ECONNREFUSED 10.0.0.1:5432 user=admin password=hunter2'))
  check('an unexpected error becomes a 500', mapped.status, 500)
  check('...with a generic message', mapped.body.error.code, 'internal')
  ok('...and no internal detail', !JSON.stringify(mapped.body).includes('hunter2'))
}

/* ---------------- 9. store port and the postgres SQL ---------------- */

console.log('\nAPI — store drivers')

const { createMemoryStore } = await import('../api/_lib/store-memory.js')
const { createPostgresStore } = await import('../api/_lib/store-postgres.js')

ok('the memory driver satisfies the port', (() => {
  try { assertImplementsPort(createMemoryStore()); return true } catch { return false }
})())
ok('an incomplete driver is refused', (() => {
  try { assertImplementsPort({ name: 'broken', init () {} }); return false } catch { return true }
})())
check('the port lists every method a driver must have', STORE_PORT.length, 18)

// --- atomicity: a financial row must never outlive a failed audit write ---

{
  const mem = createMemoryStore()
  await mem.init()
  await mem.upsertShop({ id: 's_atomic', name: 'Atomic', createdAt: 1 })
  await mem.upsertCustomer({ id: 'c_atomic', shopId: 's_atomic', name: 'A', nameKey: 'a', createdAt: 1 })

  const txn = {
    id: 't_atomic', shopId: 's_atomic', customerId: 'c_atomic', type: 'credit',
    amountPaise: 25000, idempotencyKey: 'atomic-1', source: 'api',
    transcript: '', note: '', reversalOf: null, reversedBy: null, at: Date.now()
  }
  const goodAudit = {
    id: 'a_atomic', shopId: 's_atomic', action: 'transaction.recorded',
    entityType: 'transaction', entityId: txn.id, before: null, after: txn, meta: null, at: Date.now()
  }

  const written = await mem.insertTransactionWithAudit(txn, goodAudit)
  check('an atomic write stores the transaction', written.transaction.id, 't_atomic')
  check('...and its audit row, in the same call', (await mem.listAudit('s_atomic')).length, 1)

  // Now make the audit write fail, and prove the transaction does not survive.
  const poison = Object.create(null)
  Object.defineProperty(poison, 'shopId', { value: 's_atomic', enumerable: true })
  Object.defineProperty(poison, 'boom', {
    enumerable: true,
    get () { throw new Error('audit store is unavailable') }
  })

  const txn2 = { ...txn, id: 't_atomic_2', idempotencyKey: 'atomic-2' }
  let threw = null
  try { await mem.insertTransactionWithAudit(txn2, poison) } catch (e) { threw = e }

  ok('a failed audit write throws instead of returning success', threw !== null)
  check('...and the transaction is not left behind',
    await mem.getTransaction('s_atomic', 't_atomic_2'), null)
  check('...nor is its idempotency key claimed',
    await mem.findByIdempotencyKey('s_atomic', 'atomic-2'), null)
  check('...so a retry can still succeed', (await mem.insertTransactionWithAudit(
    txn2, { ...goodAudit, id: 'a_atomic_2', entityId: txn2.id })).duplicate, false)

  // The same guarantee for a reversal.
  const rev = {
    id: 't_rev_atomic', shopId: 's_atomic', customerId: 'c_atomic', type: 'payment',
    amountPaise: 25000, idempotencyKey: 'rev-atomic', source: 'reversal',
    transcript: '', note: 'Reversal', reversalOf: 't_atomic', reversedBy: null, at: Date.now()
  }
  let revThrew = null
  try {
    await mem.applyReversal({ reversal: rev, originalId: 't_atomic', shopId: 's_atomic', audit: poison })
  } catch (e) { revThrew = e }
  ok('a failed audit write on a reversal throws', revThrew !== null)
  check('...the reversal is not left behind', await mem.getTransaction('s_atomic', 't_rev_atomic'), null)
  check('...and the original is not marked reversed',
    (await mem.getTransaction('s_atomic', 't_atomic')).reversedBy, null)

  const okRev = await mem.applyReversal({
    reversal: rev, originalId: 't_atomic', shopId: 's_atomic',
    audit: { ...goodAudit, id: 'a_rev', action: 'transaction.reversed' }
  })
  check('a good reversal links the original', okRev.original.reversedBy, 't_rev_atomic')
  ok('...and audits it', (await mem.listAudit('s_atomic')).some((a) => a.action === 'transaction.reversed'))
}

// A fake executor: records every statement, answers the few the driver needs.
const statements = []
const fakeExec = async (text, params = []) => {
  statements.push({ text: text.replace(/\s+/g, ' ').trim(), params })
  if (/information_schema/.test(text)) return [{ n: 5 }]
  if (/^INSERT INTO transactions/.test(text.trim())) {
    return params[5] === 'dup' ? [] : [{
      id: params[0], shop_id: params[1], customer_id: params[2], type: params[3],
      amount_paise: String(params[4]), idempotency_key: params[5], source: params[6],
      transcript: params[7], note: params[8], reversal_of: params[9],
      reversed_by: params[10], at: String(params[11])
    }]
  }
  if (/SELECT \* FROM transactions WHERE shop_id = \$1 AND idempotency_key/.test(text)) {
    return [{
      id: 't_existing', shop_id: params[0], customer_id: 'c1', type: 'credit',
      amount_paise: '25000', idempotency_key: params[1], source: 'api',
      transcript: '', note: '', reversal_of: null, reversed_by: null, at: '1'
    }]
  }
  return []
}

const pg = await createPostgresStore('postgres://fake/db', { exec: fakeExec })
ok('the postgres driver satisfies the port', (() => {
  try { assertImplementsPort(pg); return true } catch { return false }
})())
check('the postgres driver reports itself durable', pg.durable, true)

await pg.init()
ok('init verifies the schema instead of creating it',
  statements.some((s) => /information_schema/.test(s.text)) &&
  !statements.some((s) => /CREATE TABLE/i.test(s.text)))

statements.length = 0
const newRow = await pg.insertTransaction({
  id: 't1', shopId: 's1', customerId: 'c1', type: 'credit', amountPaise: 25000,
  idempotencyKey: 'fresh', source: 'api', transcript: '', note: '', at: 123
})
check('a fresh insert is not a duplicate', newRow.duplicate, false)
check('BIGINT paise come back as a number', typeof newRow.transaction.amountPaise, 'number')
check('...with the exact value', newRow.transaction.amountPaise, 25000)
ok('the insert relies on the unique index',
  /ON CONFLICT \(shop_id, idempotency_key\) DO NOTHING/.test(statements[0].text))

const dupRow = await pg.insertTransaction({
  id: 't2', shopId: 's1', customerId: 'c1', type: 'credit', amountPaise: 25000,
  idempotencyKey: 'dup', source: 'api', transcript: '', note: '', at: 123
})
check('a conflicting insert resolves to the existing row', dupRow.duplicate, true)
check('...and returns that row, not the new id', dupRow.transaction.id, 't_existing')

statements.length = 0
await pg.markReversed('s1', 't1', 't9')
ok('markReversed refuses to overwrite a pointer', /reversed_by IS NULL/.test(statements[0].text))

statements.length = 0
await pg.listCustomers('s1')
await pg.getCustomer('s1', 'c1')
await pg.listTransactions('s1')
await pg.getTransaction('s1', 't1')
await pg.listAudit('s1')
await pg.listReminders('s1')
ok('every read filters by shop', statements.every((s) => /shop_id = \$1/.test(s.text)))

statements.length = 0
await pg.upsertCustomer({ id: 'c9', shopId: 's1', name: "'; DROP TABLE customers; --", nameKey: 'x', createdAt: 1 })
ok('a hostile name travels as a parameter', statements[0].params.includes("'; DROP TABLE customers; --"))
ok('...and never appears in the statement text', !statements[0].text.includes('DROP TABLE'))

{
  // Every statement in the driver must be parameterised. The only quoted
  // literals allowed in the file are the schema names init() looks up.
  const src = await (await import('node:fs/promises')).readFile(
    new URL('../api/_lib/store-postgres.js', import.meta.url), 'utf8')
  const interpolated = /(?:SELECT|INSERT|UPDATE|DELETE)[^`'"]*\$\{/i.test(src)
  ok('no SQL in the driver interpolates a template value', !interpolated)
  ok('the driver contains no DELETE statement', !/\bDELETE\s+FROM\b/i.test(src))
}

/* ---------------- 10. misconfiguration is reported ---------------- */

console.log('\nAPI — misconfiguration')
{
  process.env.DATABASE_URL = 'postgres://nowhere/db'
  resetStoreCache()
  const { describeStore } = await import('../api/_lib/store.js')
  const described = await describeStore()
  check('a database that will not open is reported, not hidden', described.durable, false)
  ok('...with the reason', /could not be opened/i.test(described.note))

  const health = (await import('../api/health.js')).default
  const h = await call(health, { url: '/api/health' })
  check('health still answers', h.status, 200)
  check('...and still refuses to call sync usable', h.body.syncUsable, false)

  delete process.env.DATABASE_URL
  resetStoreCache()
}

/* ------------------------------ report ------------------------------ */

console.log('')
if (failures.length) console.log('Failures:\n' + failures.join('\n'))
console.log(`  ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
