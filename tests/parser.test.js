/**
 * Parser test suite. Run with: npm test
 *
 * These are the sentences we actually heard when we described the product
 * to shopkeepers, plus the ones that broke earlier versions of the parser.
 */

import { parseUtterance } from '../src/lib/parser.js'
import { extractAmount, evaluateNumberRun } from '../src/lib/numbers.js'
import { nameSimilarity, matchCustomer } from '../src/lib/fuzzy.js'

const customers = [
  { id: 'c1', name: 'Ramesh ji' },
  { id: 'c2', name: 'Sunita' },
  { id: 'c3', name: 'Imran bhai' },
  { id: 'c4', name: 'Lakshmi akka' },
  { id: 'c5', name: 'Murugan' },
  { id: 'c6', name: 'Shabana' }
]

let pass = 0
let fail = 0
const failures = []

function check (label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) {
    pass++
  } else {
    fail++
    failures.push(`  ${label}\n     expected: ${JSON.stringify(expected)}\n     actual:   ${JSON.stringify(actual)}`)
  }
}

function entry (utterance) {
  const r = parseUtterance(utterance, { customers })
  const e = r.entries[0]
  return e ? { type: e.type, amount: e.amount, name: e.customerName } : { intent: r.intent }
}

console.log('\n  Bolkhata parser tests\n  ' + '-'.repeat(50))

/* ---------- numbers ---------- */
check('digits 250', extractAmount('250')?.amount, 250)
check('digits with comma', extractAmount('2,500 rupaye')?.amount, 2500)
check('rupee symbol', extractAmount('250 ka saaman')?.amount, 250)
check('paanch sau', evaluateNumberRun(['paanch', 'sau']), 500)
check('do hazaar', evaluateNumberRun(['do', 'hazaar']), 2000)
check('dhai sau', evaluateNumberRun(['dhai', 'sau']), 250)
check('dedh hazaar', evaluateNumberRun(['dedh', 'hazaar']), 1500)
check('paanch sau das', evaluateNumberRun(['paanch', 'sau', 'das']), 510)
check('do hazaar paanch sau', evaluateNumberRun(['do', 'hazaar', 'paanch', 'sau']), 2500)
check('digit + scale: 5 sau', extractAmount('5 sau rupaye')?.amount, 500)

/* ---------- the "likh do" trap ---------- */
// "do" is also the Hindi word for 2 — must not leak into the amount.
check('imperative do stripped', entry('paanch sau likh do'), { type: 'credit', amount: 500, name: '' })
check('digits beat imperative', entry('Ramesh ji ke naam 250 likh do'),
  { type: 'credit', amount: 250, name: 'Ramesh ji' })

/* ---------- core credit / payment ---------- */
check('credit basic', entry('Ramesh ji ke naam 250 likh do'),
  { type: 'credit', amount: 250, name: 'Ramesh ji' })
check('payment basic', entry('Sunita ne 500 diye'),
  { type: 'payment', amount: 500, name: 'Sunita' })
check('payment jama', entry('Imran bhai ne 300 jama kiya'),
  { type: 'payment', amount: 300, name: 'Imran bhai' })
check('credit udhaar', entry('Imran bhai ko 120 ka udhaar'),
  { type: 'credit', amount: 120, name: 'Imran bhai' })
check('credit le gaya', entry('Sunita 80 ka saaman le gayi'),
  { type: 'credit', amount: 80, name: 'Sunita' })
check('bare name + amount defaults to credit', entry('Ramesh 200'),
  { type: 'credit', amount: 200, name: 'Ramesh ji' })

// A repayment sentence that still contains the word "udhaar".
check('payment wins over udhaar', entry('Sunita ne udhaar ke 500 de diye'),
  { type: 'payment', amount: 500, name: 'Sunita' })

/* ---------- multiple entries in one breath ---------- */
const multi = parseUtterance('Ramesh ji ke naam 250 likh do, Sunita ne 500 diye', { customers })
check('two entries parsed', multi.entries.length, 2)
check('entry 1', { type: multi.entries[0]?.type, amount: multi.entries[0]?.amount }, { type: 'credit', amount: 250 })
check('entry 2', { type: multi.entries[1]?.type, amount: multi.entries[1]?.amount }, { type: 'payment', amount: 500 })

const multiAur = parseUtterance('Imran bhai 120 udhaar aur Sunita ne 500 diye', { customers })
check('split on aur', multiAur.entries.length, 2)

/* ---------- queries ---------- */
check('total query', parseUtterance('Aaj kitna baaki hai?', { customers }).query?.kind, 'total_outstanding')
check('customer query', parseUtterance('Ramesh ka kitna baaki hai?', { customers }).query?.kind, 'customer_balance')
check('customer query resolves', parseUtterance('Ramesh ka kitna baaki hai?', { customers }).query?.name, 'Ramesh ji')
check('query not an entry', parseUtterance('Aaj kitna baaki hai?', { customers }).entries.length, 0)
// An amount plus a write verb is an instruction even with "baaki" in it.
check('baaki + verb is entry', parseUtterance('Ramesh ke naam 250 baaki likh do', { customers }).intent, 'entries')

/* ---------- fuzzy names ---------- */
check('exact', nameSimilarity('Sunita', 'Sunita') === 1, true)
check('honorific ignored', nameSimilarity('Ramesh', 'Ramesh ji') >= 0.9, true)
check('spelling variant Suneeta', matchCustomer('Suneeta', customers).match?.name, 'Sunita')
check('spelling variant Rameysh', matchCustomer('Rameysh', customers).match?.name, 'Ramesh ji')
check('spelling variant Sunitha', matchCustomer('Sunitha', customers).match?.name, 'Sunita')
check('unknown name is not forced', matchCustomer('Venkatesh', customers).match, null)

/* ---------- unknown customer flagged, not invented ---------- */
const newCust = parseUtterance('Venkatesh ko 400 udhaar', { customers })
check('new customer flagged', newCust.entries[0]?.isNewCustomer, true)
check('new customer needs confirm', newCust.entries[0]?.needs.includes('new_customer'), true)

/* ---------- low confidence surfaces ---------- */
check('bare name lower confidence', parseUtterance('Ramesh 200', { customers }).entries[0].needs.includes('direction'), true)
check('no amount -> unknown', parseUtterance('Ramesh ji ke naam likh do', { customers }).intent, 'unknown')
check('gibberish -> unknown', parseUtterance('hello hello testing', { customers }).intent, 'unknown')

/* ---------- Kannada ---------- */
check('kannada payment', entry('Lakshmi akka 500 kottru'),
  { type: 'payment', amount: 500, name: 'Lakshmi akka' })
check('kannada credit', entry('Lakshmi akka ge 250 bareyiri'),
  { type: 'credit', amount: 250, name: 'Lakshmi akka' })

/* ---------- Tamil ---------- */
check('tamil payment', entry('Murugan 300 kuduthanga'),
  { type: 'payment', amount: 300, name: 'Murugan' })
check('tamil credit', entry('Murugan kitta 150 kadan ezhudhu'),
  { type: 'credit', amount: 150, name: 'Murugan' })

/* ---------- Devanagari digits ---------- */
check('devanagari digits', extractAmount('२५०')?.amount, 250)


/* ---------- Bolkhata 2.0 additions ---------- */
const q = (text) => parseUtterance(text, { customers }).query?.kind

check('collection query', q('Aaj kitna collection hua?'), 'collection_today')
check('vasooli query', q('Aaj kitni vasooli hui?'), 'collection_today')
check('collection is not a customer lookup', parseUtterance('Aaj kitna collection hua?', { customers }).query?.name, undefined)
check('outstanding still works', q('Aaj kitna baaki hai?'), 'total_outstanding')
check('customer balance still works', q('Ramesh ka kitna baaki hai?'), 'customer_balance')

// The brief's exact example sentences
check('brief example 1', entry('Ramesh ji ke naam 250 rupaye udhaar likh do'),
  { type: 'credit', amount: 250, name: 'Ramesh ji' })
check('brief example 2', entry('Sunita ne 500 rupaye diye'),
  { type: 'payment', amount: 500, name: 'Sunita' })

// Paise conversion for storage
check('amountPaise on entry', parseUtterance('Ramesh ko 250 udhaar', { customers }).entries[0].amountPaise, 25000)
check('amountPaise from words', parseUtterance('Ramesh ko dhai sau udhaar', { customers }).entries[0].amountPaise, 25000)

/* ---------- report ---------- */

console.log(`\n  ${pass} passed, ${fail} failed\n`)
if (failures.length) {
  console.log('  Failures:\n' + failures.join('\n') + '\n')
  process.exit(1)
}
process.exit(0)
