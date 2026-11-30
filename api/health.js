/**
 * GET /api/health
 *
 * The only endpoint that needs no token, because its whole job is to let a
 * device find out what it is talking to before it trusts it with anything.
 *
 * It reports whether a durable store is attached and whether sync is
 * configured. The client refuses to enable sync unless BOTH are true, which is
 * what keeps the app from ever telling a shopkeeper their ledger is backed up
 * when it is sitting in one serverless instance's memory.
 */

import { handler } from './_lib/http.js'
import { describeStore } from './_lib/store.js'
import { describeAuth } from './_lib/auth.js'

export default handler({
  GET: async () => {
    const store = await describeStore()
    const auth = describeAuth()
    return {
      service: 'bolkhata-api',
      version: '4.0.0',
      time: new Date().toISOString(),
      store,
      auth,
      // The single flag the client is allowed to act on.
      syncUsable: auth.configured && store.durable
    }
  }
})
