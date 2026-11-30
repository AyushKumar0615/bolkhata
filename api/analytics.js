/**
 * GET /api/analytics
 *
 * Query: ?days=<n> for the collection window, ?series=<n> for the chart length.
 *
 * Every figure here is computed by `shared/projections.js` — the same module
 * the dashboard calls. Nothing is cached, nothing is stored pre-aggregated, and
 * there is no second implementation of "outstanding credit" to drift out of
 * step with the screen. If an API number and a screen number ever disagree,
 * the rows differ; the arithmetic cannot.
 */

import { handler } from './_lib/http.js'
import { requireShop } from './_lib/auth.js'
import { getStore } from './_lib/store.js'
import * as P from '../shared/projections.js'

const clamp = (v, lo, hi, dflt) => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.trunc(n))) : dflt
}

export default handler({
  GET: async ({ req, res, query }) => {
    const { shopId } = requireShop(req, res)
    const store = await getStore()

    const [customers, transactions] = await Promise.all([
      store.listCustomers(shopId),
      store.listTransactions(shopId)
    ])

    const days = clamp(query.days, 1, 365, 30)
    const seriesDays = clamp(query.series, 1, 90, 14)
    const rows = P.withBalances(customers, transactions)

    return {
      shopId,
      computedAt: Date.now(),
      totals: {
        customers: customers.length,
        transactions: transactions.length,
        outstandingPaise: P.outstandingPaise(rows),
        // Customers in credit (the shop owes them) are reported separately
        // rather than netted off, because netting hides both numbers.
        advancePaise: rows.filter((c) => c.balancePaise < 0)
          .reduce((s, c) => s - c.balancePaise, 0)
      },
      today: P.daySummary(customers, transactions),
      collection: P.collectionStats(transactions, days),
      series: P.dailySeries(transactions, seriesDays),
      ageing: P.ageingBuckets(customers, transactions)
        // Infinity does not survive JSON; the open-ended bucket says so.
        .map((b) => ({ ...b, max: Number.isFinite(b.max) ? b.max : null })),
      followUp: P.overdue(customers, transactions, clamp(query.overdue, 1, 365, 7))
        .slice(0, 20)
        .map((c) => ({
          id: c.id, name: c.name, balancePaise: c.balancePaise,
          daysOverdue: c.daysOverdue, phone: c.phone || null
        }))
    }
  }
})
