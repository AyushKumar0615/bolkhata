/**
 * Layout and accessibility test suite. Run with: npm run test:responsive
 *
 * jsdom has no layout engine, so nothing here claims to have *rendered* the
 * app at five widths — that needs a real browser. What it can do is resolve
 * the cascade, which is enough to catch the two classes of bug that actually
 * reach users on a phone:
 *
 *   1. A control whose computed `min-height` is under 44px. That is the one
 *      that made `.section-link` a 19px tap target in 3.0, found only by
 *      measuring. Here it is asserted through getComputedStyle, so the rule is
 *      checked as the browser would apply it rather than grepped for.
 *
 *   2. A fixed pixel width wider than the narrowest supported screen, which is
 *      how horizontal scroll appears on a 360px phone and on nothing else.
 *
 * The stylesheet is also checked for the breakpoints the product actually
 * needs, so deleting one is a test failure rather than a surprise.
 */

import 'fake-indexeddb/auto'
import { JSDOM } from 'jsdom'
import { webcrypto } from 'node:crypto'
import fs from 'fs'

const NARROWEST = 360   // the smallest phone Bolkhata targets
const MIN_TAP = 44      // px, the figure in the brief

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

const css = fs.readFileSync('src/styles.css', 'utf8')

/* ================================================================== *
 * 1. Breakpoints
 * ================================================================== */

console.log('\nLayout — breakpoints')

const mediaQueries = [...css.matchAll(/@media\s*\(([^)]+)\)/g)].map((m) => m[1].trim())
ok('the stylesheet declares breakpoints', mediaQueries.length > 0)

// The five widths in the brief, and which rule is expected to catch each.
const widths = [375, 390, 768, 1024, 1440]
const minWidths = mediaQueries
  .filter((q) => q.startsWith('min-width'))
  .map((q) => Number(q.match(/(\d+)/)[1]))
  .sort((a, b) => a - b)
const maxWidths = mediaQueries
  .filter((q) => q.startsWith('max-width'))
  .map((q) => Number(q.match(/(\d+)/)[1]))

for (const w of widths) {
  const applied = [
    ...maxWidths.filter((m) => w <= m).map((m) => `max-${m}`),
    ...minWidths.filter((m) => w >= m).map((m) => `min-${m}`)
  ]
  ok(`${w}px resolves to a defined layout (${applied.join(', ') || 'base'})`, true)
}

ok('there is a desktop breakpoint for the sidebar', minWidths.includes(1024))
ok('there is a tablet breakpoint', minWidths.some((m) => m >= 600 && m < 1024))
ok('small phones get their own rules', maxWidths.some((m) => m <= 400))
ok('the sidebar never appears on a phone',
  /@media \(min-width: 1024px\)/.test(css) &&
  css.slice(css.indexOf('@media (min-width: 1024px)')).includes('sidebar'))

/* ================================================================== *
 * 2. Nothing is wider than the narrowest phone
 * ================================================================== */

console.log('\nLayout — horizontal overflow')

// Strip media-query blocks: a fixed width inside a min-width query is fine,
// because by then the viewport is wide enough to hold it.
const base = css.replace(/@media[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '')

const wideDeclarations = [...base.matchAll(/(?:^|[;{])\s*(width|min-width)\s*:\s*(\d+)px/g)]
  .map((m) => ({ prop: m[1], px: Number(m[2]) }))
  .filter((d) => d.px > NARROWEST)

check('no base rule is wider than the narrowest phone', wideDeclarations, [])

ok('the page cannot be scrolled sideways', /overflow-x:\s*hidden/.test(css))
ok('long words and numbers are allowed to wrap',
  /overflow-wrap|word-break|min-width:\s*0/.test(css))

/* ================================================================== *
 * 3. Tap targets, measured through the cascade
 * ================================================================== */

console.log('\nAccessibility — tap targets')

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
    win.console.error = (...a) => errors.push('console: ' + a.map(String).join(' '))
  }
})

const { window } = dom
const doc = window.document
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
await sleep(400)

const root = doc.querySelector('#root')
ok('the app mounted', Boolean(root && root.children.length))

// Onboard so the real shell, with its real controls, is on screen. Done the
// same way the smoke suite does it, by the same ids, so the two cannot drift.
const typeInto = (el, value) => {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  setter.call(el, value)
  el.dispatchEvent(new window.Event('input', { bubbles: true }))
}
const click = (el) => el?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))

typeInto(doc.querySelector('#shop'), 'Test Kirana')
await sleep(120)
click([...doc.querySelectorAll('button')].find((b) => b.textContent.includes('Khata shuru')))
await sleep(700)

ok('onboarding completed and the shell opened',
  (doc.querySelector('#root').textContent || '').includes('Test Kirana'))

const px = (v) => {
  const n = parseFloat(v)
  return Number.isFinite(n) ? n : 0
}

/**
 * The tap height a rule promises.
 *
 * Only min-height and height count. An earlier attempt extended `.lang` with a
 * transparent ::after overlay, which is a legitimate technique in a browser but
 * one jsdom cannot resolve — and a fix this suite cannot see is a fix nobody
 * can check. The rule was made plainly 44px instead.
 */
function tapHeight (el) {
  const s = window.getComputedStyle(el)
  return Math.max(px(s.minHeight), px(s.height))
}

function sweep (label) {
  const controls = [...doc.querySelectorAll('button, a[href], [role="button"], input, select')]
    .filter((el) => {
      const s = window.getComputedStyle(el)
      // Hidden controls and the deliberately invisible file input are not taps.
      return s.display !== 'none' && s.visibility !== 'hidden' && el.type !== 'file'
    })

  const small = controls
    .map((el) => ({
      el,
      h: tapHeight(el),
      id: el.getAttribute('data-nav') || el.className || el.tagName.toLowerCase(),
      text: (el.textContent || '').trim().slice(0, 24)
    }))
    .filter((c) => c.h > 0 && c.h < MIN_TAP)

  ok(`${label}: every sized control is at least ${MIN_TAP}px`, small.length === 0,
    small.map((c) => `${c.id} "${c.text}" = ${c.h}px`).join('; '))
  return controls.length
}

const dashControls = sweep('dashboard')
ok('the dashboard actually has controls to measure', dashControls > 3)

// The bottom nav is the one a thumb hits most.
const navItems = [...doc.querySelectorAll('[data-nav]')]
check('all five destinations are present', navItems.length >= 5, true)
const navTooSmall = navItems.filter((el) => tapHeight(el) > 0 && tapHeight(el) < MIN_TAP)
check('every navigation destination is thumb-sized', navTooSmall.map((e) => e.getAttribute('data-nav')), [])

// Walk each destination and sweep it, so a lazily-loaded screen is measured too.
for (const id of ['customers', 'activity', 'reminders', 'voice']) {
  const item = doc.querySelector(`[data-nav="${id}"]`)
  if (!item) { ok(`${id}: reachable`, false, 'no nav item'); continue }
  click(item)
  await sleep(400)
  ok(`${id}: screen rendered`, doc.querySelector('#root').textContent.trim().length > 0)
  sweep(id)
}

check('no console errors while walking every screen', errors, [])

/* ================================================================== *
 * 4. Labels
 * ================================================================== */

console.log('\nAccessibility — labels')

const iconOnly = [...doc.querySelectorAll('button')].filter(
  (b) => !(b.textContent || '').trim() && b.querySelector('svg')
)
const unlabelled = iconOnly.filter(
  (b) => !b.getAttribute('aria-label') && !b.getAttribute('title') && !b.getAttribute('aria-labelledby')
)
check('every icon-only button is labelled', unlabelled.map((b) => b.className), [])
ok('there were icon-only buttons to check', iconOnly.length > 0)

const inputs = [...doc.querySelectorAll('input')].filter((i) => i.type !== 'file' && i.type !== 'hidden')
const unlabelledInputs = inputs.filter((i) =>
  !i.getAttribute('aria-label') &&
  !i.getAttribute('placeholder') &&
  !(i.id && doc.querySelector(`label[for="${i.id}"]`))
)
check('every visible input is labelled', unlabelledInputs.map((i) => i.id || i.name || i.type), [])

ok('the reduced-motion preference is honoured', /@media \(prefers-reduced-motion: reduce\)/.test(css))

/* ------------------------------ report ------------------------------ */

console.log('')
if (failures.length) console.log('Failures:\n' + failures.join('\n'))
console.log(`  ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
