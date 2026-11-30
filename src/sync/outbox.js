/**
 * outbox.js — the durable queue of writes that have not reached a server.
 *
 * The one rule that makes this worth having: an outbox row is written in the
 * SAME IndexedDB transaction as the ledger row it describes. Either both land
 * or neither does. Enqueueing afterwards would mean a crash in between leaves
 * a transaction the server never hears about, or a queued op for a transaction
 * that was never saved — and the second one is worse, because replaying it
 * would invent money.
 *
 * It is empty on a device that has never turned sync on. `enqueueInto` is
 * called from inside `repository.js` and returns immediately unless the engine
 * has set the flag below, so the cost to the overwhelming majority of users —
 * who will never configure a server — is one boolean check per write.
 */

import { STORES, withTransaction } from '../data/db.js'
import { newId } from '../data/ids.js'

export const OP = Object.freeze({
  CUSTOMER_CREATE: 'customer.create',
  CUSTOMER_UPDATE: 'customer.update',
  TXN_CREATE: 'transaction.create',
  TXN_REVERSE: 'transaction.reverse'
})

export const STATUS = Object.freeze({
  PENDING: 'pending',
  DONE: 'done',
  // A write the server rejected on its own terms (a validation error, a
  // customer it does not have). Retrying it would fail identically for ever,
  // so it stops and waits to be looked at rather than spinning.
  BLOCKED: 'blocked'
})

/** Flipped by the engine once the owner has configured and enabled sync. */
let enabled = false

/**
 * Strictly increasing ordering key.
 *
 * `Date.now()` is not enough: three entries confirmed in one burst land in the
 * same millisecond, and sorting on equal keys is arbitrary — in testing it came
 * out reversed, which would push a payment to the server ahead of the credit it
 * settles and leave the shop's balance briefly wrong. This advances by at least
 * one per call, so two ops are never equal.
 *
 * Seeded from the clock, so after a reload the first new value still sorts
 * after everything the previous session queued: a burst can only push the
 * counter a few milliseconds past real time, and a reload takes longer.
 */
let lastSeq = 0
function nextSeq () {
  const now = Date.now()
  lastSeq = now > lastSeq ? now : lastSeq + 1
  return lastSeq
}
export const setOutboxEnabled = (v) => { enabled = Boolean(v) }
export const isOutboxEnabled = () => enabled

/**
 * Add an op to the queue using a store handle from an open transaction.
 *
 * Takes the handle rather than opening its own transaction, precisely so the
 * caller can keep it atomic with the ledger write.
 */
export function enqueueInto (stores, { shopId, kind, payload, idempotencyKey }) {
  if (!enabled) return null
  const row = {
    id: newId('o'),
    shopId,
    kind,
    payload,
    // Carried so a replay is the same write, not a second one. This is the
    // whole reason retrying is safe.
    idempotencyKey: idempotencyKey ? String(idempotencyKey) : null,
    status: STATUS.PENDING,
    attempts: 0,
    nextAttemptAt: 0,
    lastError: null,
    // `createdAt` is the real time, for display. `seq` is the order.
    createdAt: Date.now(),
    seq: nextSeq()
  }
  stores[STORES.outbox].add(row)
  return row
}

/** Pending ops that are due, oldest first. */
export async function due (shopId, { now = Date.now(), limit = 50 } = {}) {
  const rows = await withTransaction(STORES.outbox, 'readonly', (s) =>
    s[STORES.outbox].index('shopId_status').getAll([shopId, STATUS.PENDING])
  )
  return rows
    .filter((r) => (r.nextAttemptAt || 0) <= now)
    // Ordered by `seq`, with `id` as a last-resort tie-break so the order is
    // deterministic even for rows written before `seq` existed.
    .sort((a, b) => (a.seq ?? a.createdAt) - (b.seq ?? b.createdAt) || (a.id < b.id ? -1 : 1))
    .slice(0, limit)
}

/** Counts for the status panel. Counted from rows, never estimated. */
export async function summary (shopId) {
  const mine = await listAll(shopId)
  return {
    pending: mine.filter((r) => r.status === STATUS.PENDING).length,
    blocked: mine.filter((r) => r.status === STATUS.BLOCKED).length,
    done: mine.filter((r) => r.status === STATUS.DONE).length,
    oldestPendingAt: mine.filter((r) => r.status === STATUS.PENDING)
      .reduce((min, r) => (min === null || r.createdAt < min ? r.createdAt : min), null)
  }
}

export function markDone (id, serverId = null) {
  return withTransaction(STORES.outbox, 'readwrite', async (s) => {
    const row = await s[STORES.outbox].get(id)
    if (!row) return null
    const next = { ...row, status: STATUS.DONE, serverId, lastError: null, completedAt: Date.now() }
    await s[STORES.outbox].put(next)
    return next
  })
}

/**
 * Record a failed attempt.
 *
 * `permanent` is for the errors a retry cannot fix — a 400 from the server
 * means the op is wrong, not that the network was. Everything else backs off:
 * 5s, 10s, 20s, … capped at 30 minutes, so a shop with no signal for an hour
 * makes a handful of attempts rather than thousands.
 */
export function markFailed (id, message, { permanent = false, now = Date.now() } = {}) {
  return withTransaction(STORES.outbox, 'readwrite', async (s) => {
    const row = await s[STORES.outbox].get(id)
    if (!row) return null
    const attempts = (row.attempts || 0) + 1
    const backoff = Math.min(5000 * 2 ** (attempts - 1), 1800000)
    const next = {
      ...row,
      attempts,
      status: permanent ? STATUS.BLOCKED : STATUS.PENDING,
      nextAttemptAt: permanent ? 0 : now + backoff,
      lastError: String(message || 'unknown error').slice(0, 300)
    }
    await s[STORES.outbox].put(next)
    return next
  })
}

/** Put a blocked op back in the queue. Only ever on an explicit request. */
export function retryBlocked (shopId) {
  return withTransaction(STORES.outbox, 'readwrite', async (s) => {
    const rows = await s[STORES.outbox].index('shopId_status').getAll([shopId, STATUS.BLOCKED])
    for (const row of rows) {
      await s[STORES.outbox].put({ ...row, status: STATUS.PENDING, nextAttemptAt: 0, lastError: null })
    }
    return rows.length
  })
}

/**
 * Drop completed ops older than a week.
 *
 * The audit log — not this — is the permanent record, so a finished op carries
 * no information once it is old. Nothing pending or blocked is ever removed.
 */
export function pruneDone ({ olderThanMs = 7 * 86400000, now = Date.now() } = {}) {
  return withTransaction(STORES.outbox, 'readwrite', async (s) => {
    const rows = await s[STORES.outbox].index('status').getAll(STATUS.DONE)
    let removed = 0
    for (const row of rows) {
      if (now - (row.completedAt || row.createdAt) > olderThanMs) {
        await s[STORES.outbox].delete(row.id)
        removed++
      }
    }
    return removed
  })
}

export function listAll (shopId) {
  return withTransaction(STORES.outbox, 'readonly', (s) => s[STORES.outbox].getAll())
    .then((rows) => rows.filter((r) => !shopId || r.shopId === shopId))
}
