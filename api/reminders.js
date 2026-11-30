/**
 * /api/reminders
 *
 *   GET    the reminder log for this shop
 *   POST   record that a reminder was PREPARED or OPENED
 *
 * Read this carefully, because the honest version matters more than the
 * convenient one: Bolkhata does not send WhatsApp messages. There is no
 * WhatsApp Business API here, free or otherwise. What the app does is compose a
 * message and hand it to WhatsApp, which the shopkeeper then sends themselves.
 *
 * So this endpoint accepts only two actions:
 *
 *   reminder.prepared  — a message was drafted
 *   reminder.opened    — WhatsApp was opened with that message ready
 *
 * It deliberately has no `reminder.sent` and no `delivered` field. Adding one
 * would mean storing a claim nobody verified, and a shopkeeper who believes the
 * app told the customer when it did not will stop trusting every other number.
 */

import { handler, ServiceError, withStatus } from './_lib/http.js'
import { requireShop } from './_lib/auth.js'
import { getStore } from './_lib/store.js'
import { newId } from '../shared/ids.js'

const ACTIONS = Object.freeze(['reminder.prepared', 'reminder.opened'])

export default handler({
  GET: async ({ req, res }) => {
    const { shopId } = requireShop(req, res)
    const store = await getStore()
    return {
      reminders: await store.listReminders(shopId),
      delivery: {
        channel: 'whatsapp-handoff',
        sends: false,
        note: 'Bolkhata prepares the message and opens WhatsApp. The shopkeeper sends it. Delivery is not observed and is never recorded.'
      }
    }
  },

  POST: async ({ req, res, body }) => {
    const { shopId } = requireShop(req, res)
    if (!ACTIONS.includes(body.action)) {
      throw new ServiceError(
        `action must be one of: ${ACTIONS.join(', ')}. Bolkhata cannot observe delivery, so there is no "sent".`,
        'action_invalid', 400
      )
    }
    if (!body.customerId) throw new ServiceError('A customer id is required', 'customer_required', 400)

    const store = await getStore()
    const customer = await store.getCustomer(shopId, body.customerId)
    if (!customer) throw new ServiceError('Customer not found', 'customer_not_found', 404)

    const row = await store.appendReminder({
      id: newId('r'),
      shopId,
      customerId: body.customerId,
      action: body.action,
      tone: String(body.tone || 'gentle'),
      // The composed text is kept so the log shows what was actually drafted.
      message: String(body.message || '').slice(0, 2000),
      at: Date.now()
    })
    return withStatus(201, { reminder: row })
  }
})
