/**
 * /api/customers
 *
 *   GET                 list this shop's customers
 *   POST                create one (idempotent on the normalised name)
 *   PATCH ?id=<id>      update one
 *
 * The shop comes from the verified token, never the body, so a caller can
 * only ever reach the one shop their token names.
 */

import { handler, ServiceError } from './_lib/http.js'
import { requireShop } from './_lib/auth.js'
import { getStore } from './_lib/store.js'
import * as service from './_lib/service.js'

export default handler({
  GET: async ({ req, res }) => {
    const { shopId } = requireShop(req, res)
    const store = await getStore()
    return { customers: await service.listCustomers(store, shopId) }
  },

  POST: async ({ req, res, body }) => {
    const { shopId } = requireShop(req, res)
    const store = await getStore()
    const { customer, duplicate } = await service.createCustomer(store, shopId, body)
    return { customer, duplicate }
  },

  PATCH: async ({ req, res, body, query }) => {
    const { shopId } = requireShop(req, res)
    const id = query.id || body.id
    if (!id) throw new ServiceError('A customer id is required', 'customer_required', 400)
    const store = await getStore()
    // `id`, `shopId` and `createdAt` are not patchable; service.js pins them.
    const { customer } = await service.updateCustomer(store, shopId, id, body)
    return { customer }
  }
})
