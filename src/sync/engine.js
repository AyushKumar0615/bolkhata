/**
 * engine.js — pushes the outbox up, pulls new rows down.
 *
 * The invariants, because they are the whole point of this file:
 *
 *  1. IndexedDB stays the source of truth. A failed or absent server changes
 *     nothing about what the shopkeeper can see or do.
 *  2. A pull NEVER overwrites a financial row. Transactions are immutable, so
 *     merging only ever inserts ones this device has not seen. The single
 *     exception is setting `reversedBy` on a row where it was null, which adds
 *     information and removes none.
 *  3. Anything that cannot be merged without losing data is recorded as a
 *     conflict and shown. It is not resolved by guessing, and local data wins
 *     by default — the device holding the shopkeeper's own typing is the one
 *     whose copy they can actually check.
 *  4. Sync is off unless `/api/health` says BOTH that auth is configured and
 *     that the store is durable. An in-memory server is not a backup, and the
 *     app will not describe it as one.
 *
 * Nothing here claims multi-device synchronisation on its own. It is the
 * machinery that would carry it, and whether a given deployment has it is
 * answered by the health check, not by this comment.
 */

import { STORES, withTransaction } from '../data/db.js'
import * as outbox from './outbox.js'
import { createClient, SyncHttpError } from './client.js'
import { OP, STATUS } from './outbox.js'

const META_KEY = 'sync'

export const DEFAULT_CONFIG = Object.freeze({
  enabled: false,
  url: '',
  token: '',
  lastPulledAt: 0,
  lastPushedAt: 0,
  lastError: null,
  serverDurable: false
})

/* ------------------------------------------------------------------ *
 * Configuration (persisted in the meta store)
 * ------------------------------------------------------------------ */

export async function loadConfig () {
  const row = await withTransaction(STORES.meta, 'readonly', (s) => s[STORES.meta].get(META_KEY))
  const config = { ...DEFAULT_CONFIG, ...(row?.value || {}) }
  outbox.setOutboxEnabled(Boolean(config.enabled && config.url))
  return config
}

export async function saveConfig (patch) {
  const current = await loadConfig()
  const next = { ...current, ...patch }
  await withTransaction(STORES.meta, 'readwrite', (s) =>
    s[STORES.meta].put({ key: META_KEY, value: next })
  )
  outbox.setOutboxEnabled(Boolean(next.enabled && next.url))
  return next
}

/**
 * Check a server before trusting it with anything.
 *
 * Returns what the server said about itself, and `usable` — the only flag the
 * UI is allowed to turn into "sync is on". A server that cannot store rows
 * durably is reported as unusable even though every request to it would
 * succeed, because "your ledger is backed up" would be false.
 */
/**
 * Why a probe failed, in the app's own voice.
 *
 * The client's own messages are English because they go to logs and to the
 * console. This screen is read by a shopkeeper, and half a panel in Hinglish
 * with one English sentence in the middle reads like something broke.
 */
function probeReason (err) {
  switch (err?.code) {
    case 'network':
      return 'Server se baat nahi ho payi. Internet dekhiye, aur URL sahi hai ya nahi.'
    case 'not_configured':
      return 'Pehle server ka URL likhiye.'
    case 'sync_not_configured':
      return 'Is server par SYNC_SECRET set nahi hai, isliye wo har request mana kar deta hai.'
    case 'token_missing':
    case 'token_malformed':
    case 'token_invalid':
      return 'Token sahi nahi hai. Jo server chalata hai unse naya token maangiye.'
    case 'token_expired':
      return 'Token ki tareekh nikal gayi. Naya token chahiye.'
    case 'token_revoked':
      return 'Yeh token band kar diya gaya hai. Naya token chahiye.'
    default:
      return 'Server se baat nahi ho payi.'
  }
}

export async function probe ({ url, token }) {
  const client = createClient({ url, token })
  try {
    const health = await client.health()
    const durable = Boolean(health?.store?.durable)
    const authConfigured = Boolean(health?.auth?.configured)
    return {
      reachable: true,
      durable,
      authConfigured,
      usable: Boolean(health?.syncUsable),
      driver: health?.store?.driver || 'unknown',
      note: health?.store?.note || '',
      version: health?.version || null,
      reason: !authConfigured
        ? 'Is server par SYNC_SECRET set nahi hai, isliye wo har request mana kar deta hai.'
        : !durable
          ? 'Is server ke saath koi database nahi juda. Entries tikengi nahi — yeh backup nahi hai.'
          : null
    }
  } catch (err) {
    return {
      reachable: false, durable: false, authConfigured: false, usable: false,
      driver: 'unknown', note: '', reason: probeReason(err)
    }
  }
}

/* ------------------------------------------------------------------ *
 * Push
 * ------------------------------------------------------------------ */

async function sendOp (client, op) {
  switch (op.kind) {
    case OP.CUSTOMER_CREATE:
      return client.createCustomer(op.payload)
    case OP.CUSTOMER_UPDATE:
      return client.updateCustomer(op.payload.id, op.payload.patch)
    case OP.TXN_CREATE:
      return client.createTransaction(op.payload)
    case OP.TXN_REVERSE:
      return client.reverseTransaction(op.payload.transactionId, {
        reason: op.payload.reason || '',
        idempotencyKey: op.idempotencyKey
      })
    default:
      throw new SyncHttpError(`Unknown queued operation: ${op.kind}`, { code: 'op_unknown', retryable: false })
  }
}

/**
 * Drain the queue, oldest first, stopping at the first network failure.
 *
 * Stopping matters: the ops are ordered, and pushing a payment before the
 * credit it settles would leave the server briefly showing a negative balance.
 * A permanent rejection does not stop the drain — that op is blocked and the
 * rest can still go.
 */
export async function push (config, { client = createClient(config), now = Date.now(), shopId } = {}) {
  const result = { attempted: 0, sent: 0, duplicates: 0, blocked: 0, deferred: 0, authFailed: false }
  if (!config.enabled || !config.url || !shopId) return result

  const ops = await outbox.due(shopId, { now })
  for (const op of ops) {
    result.attempted++
    try {
      const response = await sendOp(client, op)
      const serverId = response?.transaction?.id || response?.customer?.id || response?.reversal?.id || null
      await outbox.markDone(op.id, serverId)
      if (response?.duplicate) result.duplicates++
      else result.sent++
    } catch (err) {
      const retryable = err instanceof SyncHttpError ? err.retryable : true
      if (err instanceof SyncHttpError && (err.status === 401 || err.status === 403)) {
        // The credential is wrong, not the op. Blocking every queued write
        // would hide a problem the owner can fix in one field.
        result.authFailed = true
        result.deferred += ops.length - result.attempted + 1
        await outbox.markFailed(op.id, err.message, { permanent: false, now })
        break
      }
      await outbox.markFailed(op.id, err.message, { permanent: !retryable, now })
      if (retryable) {
        result.deferred += ops.length - result.attempted + 1
        break
      }
      result.blocked++
    }
  }
  return result
}

/* ------------------------------------------------------------------ *
 * Pull and merge
 * ------------------------------------------------------------------ */

/**
 * Decide what to do with a remote transaction, without writing anything.
 *
 * Pure so it can be tested exhaustively, which matters more here than
 * anywhere else in the app: this is the function that could lose money.
 */
export function classifyTransaction (remote, local) {
  if (!local) return { action: 'insert' }

  // Same idempotency key, different id: both devices wrote the same intended
  // entry. That is the system working — one row, two names for it. Keep ours.
  if (local.id !== remote.id) {
    return { action: 'conflict', reason: 'duplicate_id', detail: 'The same entry exists locally under a different id.' }
  }

  const sameMoney = local.amountPaise === remote.amountPaise &&
    local.type === remote.type &&
    local.customerId === remote.customerId

  if (!sameMoney) {
    // Two different amounts under one id means something is wrong upstream.
    // Overwriting either way would destroy a record, so neither is touched.
    return {
      action: 'conflict',
      reason: 'amount_mismatch',
      detail: `Local ${local.type} ${local.amountPaise}p vs server ${remote.type} ${remote.amountPaise}p.`
    }
  }

  // Adding a reversal pointer we did not have is new information, not a
  // change: it can only ever go from null to an id, never the other way.
  if (!local.reversedBy && remote.reversedBy) {
    return { action: 'mark_reversed', reversedBy: remote.reversedBy }
  }
  if (local.reversedBy && remote.reversedBy && local.reversedBy !== remote.reversedBy) {
    return { action: 'conflict', reason: 'reversal_mismatch', detail: 'The entry was reversed twice, differently.' }
  }

  return { action: 'skip' }
}

/** Customers are editable, so a differing edit is a real conflict. */
export function classifyCustomer (remote, local) {
  if (!local) return { action: 'insert' }
  if (local.name === remote.name && local.phone === remote.phone) return { action: 'skip' }
  return {
    action: 'conflict',
    reason: 'customer_edited',
    detail: `Local "${local.name}" vs server "${remote.name}". Kept the local copy.`
  }
}

/**
 * Fetch and merge. Returns a report, including every conflict found.
 *
 * Writes happen in one IndexedDB transaction per entity type, so a failure
 * halfway leaves the ledger consistent rather than half-merged.
 */
export async function pull (config, { client = createClient(config), shopId } = {}) {
  const report = { customersAdded: 0, transactionsAdded: 0, reversalsLinked: 0, conflicts: [], pulledAt: null }
  if (!config.enabled || !config.url || !shopId) return report

  const [{ customers = [] }, { transactions = [] }] = await Promise.all([
    client.listCustomers(),
    // Deliberately no `since` on the first pull, and a generous overlap after
    // that: re-reading a row is free and idempotent, missing one is not.
    client.listTransactions(Math.max(0, (config.lastPulledAt || 0) - 86400000))
  ])

  const mine = (rows) => rows.filter((r) => r.shopId === shopId)

  await withTransaction([STORES.customers], 'readwrite', async (s) => {
    for (const remote of mine(customers)) {
      const local = await s[STORES.customers].get(remote.id)
      const verdict = classifyCustomer(remote, local)
      if (verdict.action === 'insert') {
        await s[STORES.customers].put(remote)
        report.customersAdded++
      } else if (verdict.action === 'conflict') {
        report.conflicts.push({ entity: 'customer', id: remote.id, ...verdict })
      }
    }
  })

  await withTransaction([STORES.transactions], 'readwrite', async (s) => {
    for (const remote of mine(transactions)) {
      const byId = await s[STORES.transactions].get(remote.id)
      const byKey = byId || await s[STORES.transactions].index('idempotencyKey').get(remote.idempotencyKey)
      const verdict = classifyTransaction(remote, byKey)

      if (verdict.action === 'insert') {
        await s[STORES.transactions].add(remote)
        report.transactionsAdded++
      } else if (verdict.action === 'mark_reversed') {
        await s[STORES.transactions].put({ ...byKey, reversedBy: verdict.reversedBy })
        report.reversalsLinked++
      } else if (verdict.action === 'conflict') {
        report.conflicts.push({ entity: 'transaction', id: remote.id, ...verdict })
      }
    }
  })

  report.pulledAt = Date.now()

  // Conflicts go in the audit log too. They are the one sync event that is
  // worth keeping permanently, because they are the only one that means a
  // human has to look at something.
  if (report.conflicts.length) {
    const { appendAudit } = await import('../data/repository.js')
    await appendAudit({
      shopId,
      action: 'sync.conflict',
      entityType: 'sync',
      entityId: 'pull',
      meta: { conflicts: report.conflicts.slice(0, 20) }
    })
  }

  return report
}

/* ------------------------------------------------------------------ *
 * One cycle
 * ------------------------------------------------------------------ */

/** Push then pull. Push first, so this device's own writes are never lost. */
export async function sync ({ shopId, now = Date.now() } = {}) {
  const config = await loadConfig()
  if (!config.enabled || !config.url) {
    return { ran: false, reason: 'Sync is not enabled on this device.' }
  }

  const client = createClient(config)
  try {
    const pushed = await push(config, { client, shopId, now })
    if (pushed.authFailed) {
      await saveConfig({ lastError: 'The device token was refused. Check it in Settings.' })
      return { ran: true, pushed, pulled: null, error: 'token_refused' }
    }
    const pulled = await pull(config, { client, shopId })
    await saveConfig({
      lastPushedAt: now,
      lastPulledAt: pulled.pulledAt || config.lastPulledAt,
      lastError: null
    })
    await outbox.pruneDone({ now })
    return { ran: true, pushed, pulled, error: null }
  } catch (err) {
    await saveConfig({ lastError: err.message })
    return { ran: true, pushed: null, pulled: null, error: err.message }
  }
}

export { outbox, STATUS, OP }
