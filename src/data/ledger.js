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
import { uuid } from './ids.js'
import * as P from '../../shared/projections.js'

// The derived figures moved to `shared/projections.js` in 4.0 so the analytics
// endpoint computes them with this exact code rather than a second copy. The
// methods below stay as the UI's entry points; each one is now a one-line
// delegation, and these re-exports keep every existing import path working.
export { TXN_TYPES }
export const DAY_MS = P.DAY_MS
export const signedTotal = P.signedTotal
export const oldestUnsettledCredit = P.oldestUnsettledCredit
export const daysBetween = P.daysBetween
export const startOfDay = P.startOfDay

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
  findRecentSimilar (query) {
    return P.findRecentSimilar(this.transactions, query)
  }

  /* ---------------- derived figures ---------------- */

  transactionsFor (customerId) {
    return this.transactions.filter((t) => t.customerId === customerId)
  }

  /** Positive means the customer owes the shop. Exact integer paise. */
  balanceOf (customerId) {
    return P.signedTotal(this.transactionsFor(customerId))
  }

  /** Customers with balances and ageing, sorted by who owes most. */
  withBalances () {
    return P.withBalances(this.customers, this.transactions)
  }

  totalOutstandingPaise () {
    return P.outstandingPaise(this.withBalances())
  }

  /** Totals for a calendar day (defaults to today, local time). */
  daySummary (dayStart = P.startOfDay()) {
    return P.daySummary(this.customers, this.transactions, dayStart)
  }

  /** Per-day totals for the last `days` days, oldest first. For charts. */
  dailySeries (days = 14) {
    return P.dailySeries(this.transactions, days)
  }

  /** How the outstanding money is aged. */
  ageingBuckets () {
    return P.ageingBuckets(this.customers, this.transactions)
  }

  /** Customers worth chasing: they owe, and the oldest debt has aged. */
  overdue (minDays = 7) {
    return P.overdue(this.customers, this.transactions, minDays)
  }

  /** Recent activity across the whole shop, newest first. */
  recentTransactions (limit = 50) {
    return [...this.transactions].sort((a, b) => b.at - a.at).slice(0, limit)
  }

  /** Collection rate over a window: paid as a share of credit given. */
  collectionStats (days = 30) {
    return P.collectionStats(this.transactions, days)
  }
}
