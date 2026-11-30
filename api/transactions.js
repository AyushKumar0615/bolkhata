/**
 * /api/transactions
 *
 *   GET  ?since=<ms>    list this shop's transactions
 *   POST                append a credit (or any validated entry)
 *
 * A POST carrying an `idempotencyKey` already seen returns the row that was
 * written the first time, with `duplicate: true`, and HTTP 200. It does not
 * write a second row and it does not report an error — a retry after a dropped
 * response must be safe, or an offline queue cannot exist.
 *
 * Amounts are validated by `shared/txn-rules.js`, the same module the browser
 * uses. A client that skips its own checks gets the identical error code here.
 */

import { handler, withStatus } from './_lib/http.js'
import { requireShop } from './_lib/auth.js'
import { getStore } from './_lib/store.js'
import * as service from './_lib/service.js'

export default handler({
  GET: async ({ req, res, query }) => {
    const { shopId } = requireShop(req, res)
    const store = await getStore()
    const since = Number(query.since) || 0
    return { transactions: await service.listTransactions(store, shopId, { since }) }
  },

  POST: async ({ req, res, body }) => {
    const { shopId } = requireShop(req, res)
    const store = await getStore()
    const { transaction, duplicate } = await service.recordTransaction(store, shopId, body)
    // 200 for a replay, 201 for a row that is new.
    return withStatus(duplicate ? 200 : 201, { transaction, duplicate })
  }
})
