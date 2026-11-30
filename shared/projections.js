/**
 * shared/projections.js — every derived figure Bolkhata shows.
 *
 * Pure functions over `(customers, transactions)`. No storage, no clock except
 * where a day boundary genuinely needs one, no browser or Node API.
 *
 * It lives in `shared/` because the dashboard and the analytics endpoint must
 * not compute "outstanding credit" two different ways. The server imports the
 * same functions, so an API figure and a screen figure that disagree would mean
 * the rows differ, not the arithmetic — which is the only kind of disagreement
 * worth debugging.
 *
 * All money is integer paise and summed with `sumPaise`, which refuses
 * non-integers, so a float can never creep into a total.
 */

import { sumPaise } from './money.js'
import { TXN_TYPES } from './txn-rules.js'

export const DAY_MS = 86400000

/** Positive means the customer owes the shop. Exact integer paise. */
export function signedTotal (txns) {
  let total = 0
  for (const t of txns) {
    total += t.type === TXN_TYPES.CREDIT ? t.amountPaise : -t.amountPaise
  }
  return total
}

/**
 * Oldest credit not yet covered by later payments, FIFO.
 *
 * This is what "overdue" should mean. "Hasn't visited in a while" is a
 * different thing — a customer can clear their balance and then not come
 * back, and chasing them for nothing would be worse than useless.
 */
export function oldestUnsettledCredit (txns) {
  const asc = [...txns].sort((a, b) => a.at - b.at)
  let credits = []
  for (const t of asc) {
    if (t.type === TXN_TYPES.CREDIT) {
      credits.push({ at: t.at, remaining: t.amountPaise })
    } else {
      let pay = t.amountPaise
      for (const c of credits) {
        if (pay <= 0) break
        const used = Math.min(c.remaining, pay)
        c.remaining -= used
        pay -= used
      }
      credits = credits.filter((c) => c.remaining > 0)
    }
  }
  return credits.length ? credits[0].at : null
}

export function daysBetween (a, b) {
  return Math.max(0, Math.floor((b - a) / DAY_MS))
}

export function startOfDay (ts = Date.now()) {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** Customers with balances and ageing, sorted by who owes most. */
export function withBalances (customers, transactions, now = Date.now()) {
  const byCustomer = new Map()
  for (const t of transactions) {
    if (!byCustomer.has(t.customerId)) byCustomer.set(t.customerId, [])
    byCustomer.get(t.customerId).push(t)
  }
  return customers
    .map((c) => {
      const txns = byCustomer.get(c.id) || []
      const balancePaise = signedTotal(txns)
      const last = txns.length ? txns[txns.length - 1].at : c.createdAt
      const oldest = oldestUnsettledCredit(txns)
      return {
        ...c,
        balancePaise,
        transactions: [...txns].sort((a, b) => b.at - a.at),
        transactionCount: txns.length,
        lastActivity: last,
        daysSinceActivity: daysBetween(last, now),
        daysOverdue: oldest ? daysBetween(oldest, now) : 0
      }
    })
    .sort((a, b) => b.balancePaise - a.balancePaise)
}

/** Sum of positive balances only. Credit owed TO the shop. */
export function outstandingPaise (rows) {
  return rows.filter((c) => c.balancePaise > 0).reduce((s, c) => s + c.balancePaise, 0)
}

const givenIn = (txns) => sumPaise(txns.filter((t) => t.type === TXN_TYPES.CREDIT).map((t) => t.amountPaise))
const collectedIn = (txns) => sumPaise(txns.filter((t) => t.type === TXN_TYPES.PAYMENT).map((t) => t.amountPaise))

/** Totals for a calendar day (defaults to today, local time). */
export function daySummary (customers, transactions, dayStart = startOfDay(), now = Date.now()) {
  const dayEnd = dayStart + DAY_MS
  const inDay = transactions.filter((t) => t.at >= dayStart && t.at < dayEnd)
  const given = givenIn(inDay)
  const collected = collectedIn(inDay)
  const rows = withBalances(customers, transactions, now)
  return {
    dayStart,
    givenPaise: given,
    collectedPaise: collected,
    netPaise: given - collected,
    count: inDay.length,
    outstandingPaise: outstandingPaise(rows),
    customersTouched: new Set(inDay.map((t) => t.customerId)).size,
    topDebtors: rows.filter((c) => c.balancePaise > 0).slice(0, 5)
  }
}

/** Per-day totals for the last `days` days, oldest first. For charts. */
export function dailySeries (transactions, days = 14, today = startOfDay()) {
  const out = []
  for (let i = days - 1; i >= 0; i--) {
    const start = today - i * DAY_MS
    const end = start + DAY_MS
    const inDay = transactions.filter((t) => t.at >= start && t.at < end)
    out.push({
      dayStart: start,
      givenPaise: givenIn(inDay),
      collectedPaise: collectedIn(inDay),
      count: inDay.length
    })
  }
  return out
}

/**
 * How the outstanding money is aged. This is the number that tells an
 * owner whether their credit book is healthy or quietly rotting.
 */
export function ageingBuckets (customers, transactions, now = Date.now()) {
  const buckets = [
    { label: '0–7', min: 0, max: 7, paise: 0, count: 0 },
    { label: '8–15', min: 8, max: 15, paise: 0, count: 0 },
    { label: '16–30', min: 16, max: 30, paise: 0, count: 0 },
    { label: '30+', min: 31, max: Infinity, paise: 0, count: 0 }
  ]
  for (const c of withBalances(customers, transactions, now)) {
    if (c.balancePaise <= 0) continue
    const b = buckets.find((x) => c.daysOverdue >= x.min && c.daysOverdue <= x.max)
    if (b) { b.paise += c.balancePaise; b.count += 1 }
  }
  return buckets
}

/** Customers worth chasing: they owe, and the oldest debt has aged. */
export function overdue (customers, transactions, minDays = 7, now = Date.now()) {
  return withBalances(customers, transactions, now)
    .filter((c) => c.balancePaise > 0 && c.daysOverdue >= minDays)
}

/** Collection rate over a window: paid as a share of credit given. */
export function collectionStats (transactions, days = 30, today = startOfDay()) {
  const since = today - (days - 1) * DAY_MS
  const window = transactions.filter((t) => t.at >= since)
  const given = givenIn(window)
  const collected = collectedIn(window)
  return {
    days,
    givenPaise: given,
    collectedPaise: collected,
    // Undefined rather than 0 when nothing was given — a shop that gave no
    // credit has no collection rate, and showing 0% would read as failure.
    rate: given > 0 ? collected / given : null,
    activeCustomers: new Set(window.map((t) => t.customerId)).size
  }
}

/**
 * Warn about a suspiciously identical entry, without blocking it.
 *
 * A shop really does sell two ₹50 items to the same person minutes apart,
 * so this cannot be a hard rule — but an accidental second confirm looks
 * exactly the same, and the owner is the one who can tell them apart.
 */
export function findRecentSimilar (transactions, { customerId, type, amountPaise, withinMs = 120000, now = Date.now() }) {
  const cutoff = now - withinMs
  return transactions.find(
    (t) => t.customerId === customerId &&
      t.type === type &&
      t.amountPaise === amountPaise &&
      !t.reversalOf &&
      !t.reversedBy &&
      t.at >= cutoff
  ) || null
}
