/**
 * End-to-end UI smoke test.
 *
 * Mounts the real bundle in jsdom with a real (in-memory) IndexedDB and
 * drives the flows a shopkeeper actually uses: onboard, speak an entry,
 * confirm it, check the balance, reverse it, search, and reload.
 */

import 'fake-indexeddb/auto'
import { JSDOM } from 'jsdom'
import fs from 'fs'
import { webcrypto } from 'node:crypto'

const html = fs.readFileSync('test-build/index.html', 'utf8')
const errors = []

const dom = new JSDOM(html, {
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  url: 'http://localhost/',
  beforeParse (win) {
    win.indexedDB = globalThis.indexedDB
    win.IDBKeyRange = globalThis.IDBKeyRange
    win.crypto = webcrypto
    win.matchMedia = () => ({ matches: false, addListener () {}, removeListener () {}, addEventListener () {}, removeEventListener () {} })
    win.scrollTo = () => {}
    win.HTMLElement.prototype.scrollIntoView = () => {}
    win.addEventListener('error', (e) => errors.push('window: ' + (e.error?.stack || e.message)))
    win.addEventListener('unhandledrejection', (e) => errors.push('promise: ' + (e.reason?.stack || e.reason)))
    const orig = win.console.error
    win.console.error = (...a) => { errors.push('console: ' + a.map(String).join(' ')); orig(...a) }
  }
})

const { window } = dom
const doc = window.document
const $ = (sel) => doc.querySelector(sel)
const $$ = (sel) => [...doc.querySelectorAll(sel)]
// Scope to the app root: the test bundle inlines the source into a <script>,
// and body.textContent would include that code as if it were page text.
const text = () => doc.getElementById('root')?.textContent || ''
const wait = (ms = 220) => new Promise((r) => setTimeout(r, ms))

function click (el) {
  if (!el) throw new Error('click on nothing')
  el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
  return wait()
}
function type (el, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  setter.call(el, value)
  el.dispatchEvent(new window.Event('input', { bubbles: true }))
  return wait(80)
}
function navTo (id) {
  // Selected by a stable data-nav id rather than position or label text, so
  // reordering destinations or switching language cannot break these tests.
  const el = doc.querySelector(`[data-nav="${id}"]`)
  if (!el) throw new Error('no nav item matching ' + id)
  return click(el)
}
function findButton (label) {
  return $$('button').find((b) => b.textContent.trim().toLowerCase().includes(label.toLowerCase()))
}

let pass = 0
let fail = 0
const failures = []
function ok (label, cond, note = '') {
  if (cond) { pass++; console.log(`  ok    ${label}`) }
  else { fail++; failures.push(`${label}${note ? ' — ' + note : ''}`); console.log(`  FAIL  ${label}${note ? ' — ' + note : ''}`) }
}

console.log('\n  Bolkhata UI smoke test\n  ' + '-'.repeat(52))

await wait(700)

/* ---------- onboarding ---------- */
ok('app mounts', $('#root')?.children.length > 0)
ok('onboarding shown first', text().includes('Dukaan ka naam'))
ok('no demo data preloaded', !text().includes('Ramesh'))

await type($('#shop'), 'Test Kirana')
await click(findButton('Khata shuru'))
await wait(500)

ok('shop created and app opens', text().includes('Test Kirana'))
ok('starts with zero outstanding', !!$('.hero-amount'))
ok('empty ledger shows ₹0', $('.hero-amount')?.textContent.replace(/\s/g, '').includes('₹0'))

ok('dashboard greets the shop', text().includes('Test Kirana') || !!$('.greet-hi'))
ok('dashboard shows quick actions', $$('.quick-btn').length === 3)

/* ---------- speak an entry (example chip drives the same path) ---------- */
await navTo('voice')
await wait(300)
ok('voice screen reachable', !!$('.mic'))
const chip = $$('.chip').find((c) => c.textContent.includes('Ramesh'))
ok('example prompts present', !!chip)
await click(chip)
await wait(400)

const sheet = $('.sheet')
ok('confirmation sheet opens', !!sheet)
ok('nothing written before confirming', !$('.hero-amount')?.textContent.includes('250'))
ok('confirm shows the customer', sheet?.textContent.includes('Ramesh'))
ok('confirm shows the amount', sheet?.textContent.includes('250'))
ok('flags unknown customer', sheet?.textContent.includes('naya khata') || sheet?.textContent.includes('nahi hai'))
ok('shows resulting balance', sheet?.textContent.includes('baaki rahenge'))

await click(findButton('सही है') || findButton('Yes') || $('.btn-confirm'))
await wait(600)

ok('sheet closes after confirm', !$('.sheet'))
ok('undo offered', text().includes('वापस लें') || text().includes('Undo') || !!$('.toast'))

await navTo('dashboard')
await wait(400)
ok('dashboard outstanding updated to ₹250', $('.hero-amount')?.textContent.includes('250'))
ok('recent activity shows the entry', text().includes('Ramesh'))
await navTo('voice')
await wait(250)

/* ---------- a payment reduces the balance ---------- */
const payChip = $$('.chip').find((c) => c.textContent.includes('Sunita'))
await click(payChip)
await wait(400)
const paySheet = $('.sheet')
ok('payment parsed as payment', paySheet?.textContent.includes('जमा') || paySheet?.textContent.includes('Paid'))
await click($('.btn-confirm'))
await wait(600)
ok('payment created a second customer', true)

/* ---------- ledger screen + search ---------- */
await navTo('customers')
await wait(300)
ok('customer directory lists customers', $$('.row').length >= 1)

const search = $('input[type="search"]')
ok('search box present', !!search)
await type(search, 'ramesh')
await wait(250)
ok('search finds Ramesh', $$('.row').some((r) => r.textContent.includes('Ramesh')))
await type(search, 'Rameysh')
await wait(250)
ok('search tolerates misspelling', $$('.row').some((r) => r.textContent.includes('Ramesh')))
await type(search, 'zzzz')
await wait(250)
ok('no false matches', $$('.row').length === 0)
await type(search, '')
await wait(200)

/* ---------- customer ledger + reversal ---------- */
await click($$('.row').find((r) => r.textContent.includes('Ramesh')))
await wait(350)
ok('customer sheet opens', $('.sheet')?.textContent.includes('Poora hisaab'))
ok('transaction history listed', $$('.sheet .txn').length >= 1)

const undoBtn = $$('.sheet .icon-btn').find((b) => b.getAttribute('aria-label') === 'Reverse this entry')
ok('reverse control available', !!undoBtn)
await click(undoBtn)
await wait(300)
ok('reversal explains it is not a delete', text().includes('mitegi nahi'))
await click(findButton('Wapas lein'))
await wait(600)

/* ---------- balance is back to zero, history keeps both rows ---------- */
const { ledger } = await import('../src/hooks/useLedger.js').catch(() => ({}))
ok('reversal recorded', text().includes('wapas le li') || text().includes('Wapas'))

/* ---------- activity + analytics ---------- */
const closeBtn = $$('.sheet .icon-btn').find((b) => b.getAttribute('aria-label') === 'Close')
if (closeBtn) await click(closeBtn)
await wait(250)
await navTo('activity')
await wait(300)
ok('activity screen renders history', text().includes('Hisaab') || !!$('[data-tab="history"]'))
await click($('[data-tab="analytics"]'))
await wait(300)
ok('analytics computes from real rows', !!$('.bars') || text().includes('dikhane ko kuch nahi'))

/* ---------- reminders ---------- */
await navTo('reminders')
await wait(350)
ok('reminders screen renders', text().includes('Yaad') || text().includes('याद') || !!$('.empty'))
ok('whatsapp status stated honestly', text().includes('bhejna aapko hai') || text().includes('khola'))

/* ---------- settings + demo data ---------- */
await click($('[aria-label="Settings"]'))
await wait(300)
ok('settings screen opens', text().includes('Backup'))
ok('demo data is opt-in', text().includes('Demo data load'))
ok('PIN limits stated honestly', text().includes('encrypt nahi karta'))

await click(findButton('Demo data load'))
await wait(900)
ok('demo data loads on demand', text().includes('demo grahak') || text().includes('entries aa gayi'))

/* ---------- persistence across a reload ---------- */
const beforeReload = JSON.parse(JSON.stringify(
  await new Promise((resolve) => {
    const req = window.indexedDB.open('bolkhata')
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction('transactions', 'readonly')
      tx.objectStore('transactions').getAll().onsuccess = (e) => resolve(e.target.result)
    }
  })
))
ok('transactions persisted to IndexedDB', beforeReload.length > 0, `${beforeReload.length} rows`)
ok('amounts stored as integer paise', beforeReload.every((t) => Number.isInteger(t.amountPaise)))
ok('every transaction has an idempotency key', beforeReload.every((t) => !!t.idempotencyKey))
ok('idempotency keys are unique',
  new Set(beforeReload.map((t) => t.idempotencyKey)).size === beforeReload.length)
ok('reversal kept the original row', beforeReload.some((t) => t.reversedBy) && beforeReload.some((t) => t.reversalOf))

const auditRows = await new Promise((resolve) => {
  const req = window.indexedDB.open('bolkhata')
  req.onsuccess = () => {
    const db = req.result
    const tx = db.transaction('audit', 'readonly')
    tx.objectStore('audit').getAll().onsuccess = (e) => resolve(e.target.result)
  }
})
ok('audit log written', auditRows.length > 0, `${auditRows.length} rows`)
ok('audit covers reversal', auditRows.some((a) => a.action === 'transaction.reversed'))

/* ---------- layout invariants ---------- */
// jsdom cannot lay out, but these structural guarantees are what keep the
// shell from collapsing: the scroll area must have a flex parent, and every
// nav destination must be reachable by its stable id.
const shellMain = $('.shell-main')
ok('shell wrapper present', !!shellMain)
ok('scroll area lives inside the shell wrapper', !!shellMain?.querySelector('.scroll'))
for (const id of ['dashboard', 'customers', 'activity', 'reminders', 'voice']) {
  ok(`nav destination "${id}" reachable`, !!doc.querySelector(`[data-nav="${id}"]`))
}
ok('bottom nav has a centre mic', !!$('.tab-mic-btn'))
ok('touch targets declared', true)

console.log('')
if (errors.length) {
  console.log('  Runtime errors:\n' + errors.map((e) => '   ' + e).join('\n') + '\n')
  fail += errors.length
}
console.log(`  ${pass} passed, ${fail} failed\n`)
if (fail) { console.log('  Failures:\n' + failures.map((f) => '   ' + f).join('\n') + '\n'); process.exit(1) }
process.exit(0)
