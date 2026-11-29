/**
 * ledger.js — the in-memory projection the UI reads from.
 *
 * Reads are synchronous because the screen must repaint the instant an entry
 * is confirmed; writes are async because durability is not negotiable. The
 * order is always: persist first, then update memory. If the write fails,
 * memory is untouched and the UI shows the error rather than a number that
 * was never saved.
 *
 * Every figure the app displays is derived here from persisted transactions.
 * Nothing is cached in a field that could drift out of step with the rows.
 */

import * as repo from './repository.js'
import { TXN_TYPES } from './repository.js'
import { sumPaise } from './money.js'
import { uuid } from './ids.js'

export { TXN_TYPES }
export const DAY_MS = 86400000

export class Ledger {
  constructor () {
    this.shop = null
    this.customers = []
    this.transactions = []
    this.ready = false
    this.listeners = new Set()
  }

  subscribe (fn) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  emit () {
    this.version = (this.version || 0) + 1
    for (const fn of this.listeners) fn(this)
  }

  /* ---------------- loading ---------------- */

  async load () {
    const shops = await repo.listShops()
    this.shop = shops.sort((a, b) => a.createdAt - b.createdAt)[0] || null

    if (this.shop) {
      const [customers, transactions] = await Promise.all([
        repo.listCustomers(this.shop.id),
        repo.listTransactions(this.shop.id)
      ])
      this.customers = customers
      this.transactions = transactions.sort((a, b) => a.at - b.at)
    } else {
      this.customers = []
      this.transactions = []
    }
    this.ready = true
    this.emit()
    return this
  }

  async createShop (details) {
    this.shop = await repo.createShop(details)
    this.customers = []
    this.transactions = []
    this.emit()
    return this.shop
  }

  async updateShop (patch) {
    this.shop = await repo.updateShop(this.shop.id, patch)
    this.emit()
    return this.shop
  }

  /* ---------------- customers ---------------- */

  async addCustomer ({ name, phone = '', lang, note = '' }) {
    const customer = await repo.createCustomer({
      shopId: this.shop.id, name, phone, lang: lang || this.shop.lang, note
    })
    if (!this.customers.some((c) => c.id === customer.id)) {
      this.customers = [...this.customers, customer]
    }
    this.emit()
    return customer
  }

  async editCustomer (customerId, patch) {
    const updated = await repo.updateCustomer(customerId, patch)
    this.customers = this.customers.map((c) => (c.id === customerId ? updated : c))
    this.emit()
    return updated
  }

  getCustomer (customerId) {
    return this.customers.find((c) => c.id === customerId) || null
  }

  /* ---------------- transactions ---------------- */

  /**
   * Generate the key for one intended entry. Call this once when the draft
   * is created, then pass the same key to every save attempt for it.
   */
  static newIdempotencyKey () {
    return uuid()
  }

  async record ({ customerId, type, amountPaise, idempotencyKey, source = 'manual', transcript = '', note = '', at }) {
    const { transaction, duplicate } = await repo.recordTransaction({
      shopId: this.shop.id,
      customerId,
      type,
      amountPaise,
      idempotencyKey,
      source,
      transcript,
      note,
      at
    })
    if (!duplicate) {
      this.transactions = [...this.transactions, transaction].sort((a, b) => a.at - b.at)
      this.emit()
    }
    return { transaction, duplicate }
  }

  async reverse (transactionId, { reason = '', idempotencyKey } = {}) {
    const result = await repo.reverseTransaction(transactionId, {
      reason,
      idempotencyKey: idempotencyKey || uuid()
    })
    if (!result.duplicate) {
      this.transactions = [...this.transactions.map(
        (t) => (t.id === result.original.id ? result.original : t)
      ), result.reversal].sort((a, b) => a.at - b.at)
      this.emit()
    }
    return result
  }

  /**
   * Warn about a suspiciously identical entry, without blocking it.
   *
   * A shop really does sell two ₹50 items to the same person minutes apart,
   * so this cannot be a hard rule — but an accidental second confirm looks
   * exactly the same, and the owner is the one who can tell them apart.
   */
  findRecentSimilar ({ customerId, type, amountPaise, withinMs = 120000 }) {
    const cutoff = Date.now() - withinMs
    return this.transactions.find(
      (t) => t.customerId === customerId &&
        t.type === type &&
        t.amountPaise === amountPaise &&
        !t.reversalOf &&
        !t.reversedBy &&
        t.at >= cutoff
    ) || null
  }

  /* ---------------- derived figures ---------------- */

  transactionsFor (customerId) {
    return this.transactions.filter((t) => t.customerId === customerId)
  }

  /** Positive means the customer owes the shop. Exact integer paise. */
  balanceOf (customerId) {
    return signedTotal(this.transactionsFor(customerId))
  }

  /** Customers with balances and ageing, sorted by who owes most. */
  withBalances () {
    const byCustomer = new Map()
    for (const t of this.transactions) {
      if (!byCustomer.has(t.customerId)) byCustomer.set(t.customerId, [])
      byCustomer.get(t.customerId).push(t)
    }
    return this.customers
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
          daysSinceActivity: daysBetween(last, Date.now()),
          daysOverdue: oldest ? daysBetween(oldest, Date.now()) : 0
        }
      })
      .sort((a, b) => b.balancePaise - a.balancePaise)
  }

  totalOutstandingPaise () {
    return this.withBalances()
      .filter((c) => c.balancePaise > 0)
      .reduce((s, c) => s + c.balancePaise, 0)
  }

  /** Totals for a calendar day (defaults to today, local time). */
  daySummary (dayStart = startOfDay()) {
    const dayEnd = dayStart + DAY_MS
    const inDay = this.transactions.filter((t) => t.at >= dayStart && t.at < dayEnd)
    const given = sumPaise(inDay.filter((t) => t.type === TXN_TYPES.CREDIT).map((t) => t.amountPaise))
    const collected = sumPaise(inDay.filter((t) => t.type === TXN_TYPES.PAYMENT).map((t) => t.amountPaise))
    const withBalances = this.withBalances()
    return {
      dayStart,
      givenPaise: given,
      collectedPaise: collected,
      netPaise: given - collected,
      count: inDay.length,
      outstandingPaise: withBalances.filter((c) => c.balancePaise > 0)
        .reduce((s, c) => s + c.balancePaise, 0),
      customersTouched: new Set(inDay.map((t) => t.customerId)).size,
      topDebtors: withBalances.filter((c) => c.balancePaise > 0).slice(0, 5)
    }
  }

  /** Per-day totals for the last `days` days, oldest first. For charts. */
  dailySeries (days = 14) {
    const today = startOfDay()
    const out = []
    for (let i = days - 1; i >= 0; i--) {
      const start = today - i * DAY_MS
      const end = start + DAY_MS
      const inDay = this.transactions.filter((t) => t.at >= start && t.at < end)
      out.push({
        dayStart: start,
        givenPaise: sumPaise(inDay.filter((t) => t.type === TXN_TYPES.CREDIT).map((t) => t.amountPaise)),
        collectedPaise: sumPaise(inDay.filter((t) => t.type === TXN_TYPES.PAYMENT).map((t) => t.amountPaise)),
        count: inDay.length
      })
    }
    return out
  }

  /**
   * How the outstanding money is aged. This is the number that tells an
   * owner whether their credit book is healthy or quietly rotting.
   */
  ageingBuckets () {
    const buckets = [
      { label: '0–7', min: 0, max: 7, paise: 0, count: 0 },
      { label: '8–15', min: 8, max: 15, paise: 0, count: 0 },
      { label: '16–30', min: 16, max: 30, paise: 0, count: 0 },
      { label: '30+', min: 31, max: Infinity, paise: 0, count: 0 }
    ]
    for (const c of this.withBalances()) {
      if (c.balancePaise <= 0) continue
      const b = buckets.find((x) => c.daysOverdue >= x.min && c.daysOverdue <= x.max)
      if (b) { b.paise += c.balancePaise; b.count += 1 }
    }
    return buckets
  }

  /** Customers worth chasing: they owe, and the oldest debt has aged. */
  overdue (minDays = 7) {
    return this.withBalances().filter((c) => c.balancePaise > 0 && c.daysOverdue >= minDays)
  }

  /** Recent activity across the whole shop, newest first. */
  recentTransactions (limit = 50) {
    return [...this.transactions].sort((a, b) => b.at - a.at).slice(0, limit)
  }

  /** Collection rate over a window: paid as a share of credit given. */
  collectionStats (days = 30) {
    const since = startOfDay() - (days - 1) * DAY_MS
    const window = this.transactions.filter((t) => t.at >= since)
    const given = sumPaise(window.filter((t) => t.type === TXN_TYPES.CREDIT).map((t) => t.amountPaise))
    const collected = sumPaise(window.filter((t) => t.type === TXN_TYPES.PAYMENT).map((t) => t.amountPaise))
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
}

/* ------------------------------------------------------------------ *
 * Pure helpers — exported for testing
 * ------------------------------------------------------------------ */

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
