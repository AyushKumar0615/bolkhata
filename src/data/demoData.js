/**
 * demoData.js — sample records for demos and screenshots.
 *
 * This is never loaded automatically. It is a deliberate action in Settings,
 * every row it creates goes through the same validated write path as a real
 * entry, and each one is tagged `source: 'demo'` so it can be told apart from
 * real business and removed again. Nothing here stands in for functionality
 * that does not exist.
 */

import { PAISE_PER_RUPEE } from './money.js'
import { TXN_TYPES } from './repository.js'
import { uuid } from './ids.js'

const DAY = 86400000

const PEOPLE = [
  { name: 'Ramesh ji', phone: '919876543210', lang: 'hi-IN' },
  { name: 'Sunita', phone: '919812345678', lang: 'hi-IN' },
  { name: 'Imran bhai', phone: '919900112233', lang: 'hi-IN' },
  { name: 'Lakshmi akka', phone: '919845001122', lang: 'kn-IN' },
  { name: 'Murugan', phone: '919840556677', lang: 'ta-IN' },
  { name: 'Shabana', phone: '919820334455', lang: 'hi-IN' }
]

// [personIndex, type, rupees, daysAgo, note]
const ENTRIES = [
  // Regular customer who lets it build up and pays in lumps
  [0, 'credit', 450, 26, 'atta, chawal'],
  [0, 'payment', 450, 22, ''],
  [0, 'credit', 320, 19, 'tel, masala'],
  [0, 'credit', 180, 14, 'doodh'],
  [0, 'payment', 200, 11, ''],
  [0, 'credit', 250, 5, 'saaman'],
  // Small frequent amounts, clears often
  [1, 'credit', 120, 18, ''],
  [1, 'payment', 120, 16, ''],
  [1, 'credit', 90, 9, 'sabzi'],
  [1, 'credit', 140, 4, 'doodh, bread'],
  [1, 'payment', 100, 2, ''],
  // Has drifted — oldest unpaid credit is far back
  [2, 'credit', 600, 41, 'monthly saaman'],
  [2, 'payment', 300, 35, ''],
  [2, 'credit', 420, 29, 'chai patti, cheeni'],
  [2, 'credit', 260, 21, ''],
  // Steady, moderate balance
  [3, 'credit', 380, 24, 'ration'],
  [3, 'payment', 380, 20, ''],
  [3, 'credit', 290, 12, ''],
  [3, 'credit', 150, 6, ''],
  // Pays nearly everything
  [4, 'credit', 220, 15, ''],
  [4, 'payment', 220, 13, ''],
  [4, 'credit', 175, 8, ''],
  [4, 'payment', 150, 3, ''],
  // Newest customer
  [5, 'credit', 200, 7, 'pehli baar'],
  [5, 'payment', 200, 5, ''],
  [5, 'credit', 95, 1, 'biscuit, chai patti']
]

function at (daysAgo, hour) {
  const d = new Date(Date.now() - daysAgo * DAY)
  d.setHours(hour, (daysAgo * 17) % 60, 0, 0)
  return d.getTime()
}

/**
 * Create the demo customers and entries through the real ledger API.
 * @param {Ledger} ledger
 */
export async function loadDemoData (ledger) {
  const created = []
  for (const p of PEOPLE) {
    created.push(await ledger.addCustomer({ name: p.name, phone: p.phone, lang: p.lang }))
  }

  let n = 0
  for (const [personIndex, type, rupees, daysAgo, note] of ENTRIES) {
    n++
    await ledger.record({
      customerId: created[personIndex].id,
      type: type === 'credit' ? TXN_TYPES.CREDIT : TXN_TYPES.PAYMENT,
      amountPaise: rupees * PAISE_PER_RUPEE,
      idempotencyKey: `demo:${created[personIndex].id}:${n}:${uuid().slice(0, 8)}`,
      source: 'demo',
      note,
      at: at(daysAgo, 9 + (n % 10))
    })
  }

  return { customers: created.length, transactions: ENTRIES.length }
}

export function isDemoTransaction (txn) {
  return txn?.source === 'demo'
}
