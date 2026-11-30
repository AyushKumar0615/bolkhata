/**
 * /api/repayments
 *
 *   POST                record a payment against a customer's balance
 *   POST ?reverse=<id>  append a reversal of transaction <id>
 *
 * A repayment is a transaction of type `payment`; it has its own endpoint
 * because that is how shopkeepers think about it and because a client that
 * confuses the two would otherwise silently add to a debt instead of clearing
 * it. The `type` in the body is ignored here — this endpoint only ever writes
 * payments, so a typo cannot turn a repayment into fresh credit.
 *
 * Reversal lives here rather than on /api/transactions because it is the other
 * way money comes back off the books, and because a DELETE would imply the row
 * goes away. Nothing in Bolkhata is ever deleted.
 */

import { handler, withStatus, ServiceError } from './_lib/http.js'
import { requireShop } from './_lib/auth.js'
import { getStore } from './_lib/store.js'
import * as service from './_lib/service.js'
import { TXN_TYPES } from '../shared/txn-rules.js'

export default handler({
  POST: async ({ req, res, body, query }) => {
    const { shopId } = requireShop(req, res)
    const store = await getStore()

    const reverseId = query.reverse || body.reverseTransactionId
    if (reverseId) {
      const result = await service.reverseTransaction(store, shopId, reverseId, {
        reason: body.reason || '',
        idempotencyKey: body.idempotencyKey
      })
      return withStatus(result.duplicate ? 200 : 201, result)
    }

    if (body.type && body.type !== TXN_TYPES.PAYMENT) {
      throw new ServiceError(
        'This endpoint only records payments. Use /api/transactions for credit.',
        'type_invalid', 400
      )
    }

    const { transaction, duplicate } = await service.recordTransaction(store, shopId, {
      ...body,
      type: TXN_TYPES.PAYMENT
    })
    return withStatus(duplicate ? 200 : 201, { transaction, duplicate })
  }
})
