/**
 * migrate.js — bring a v1 localStorage khata into IndexedDB.
 *
 * Anyone who used the first prototype has real entries in `bolkhata.v1`.
 * Losing them on upgrade would be exactly the failure this rewrite exists to
 * prevent, so we import them, record the migration in the audit log, and
 * leave the original localStorage key untouched as a fallback.
 */

import { STORES, withTransaction, getMeta, setMeta } from './db.js'
import { newId, nameKey } from './ids.js'
import { PAISE_PER_RUPEE } from './money.js'

const LEGACY_KEY = 'bolkhata.v1'
const MIGRATED_FLAG = 'migratedFromV1'

export function readLegacy () {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(LEGACY_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.customers)) return null
    return parsed
  } catch (_) {
    return null
  }
}

export async function alreadyMigrated () {
  return !!(await getMeta(MIGRATED_FLAG))
}

/**
 * Import legacy data into `shopId`. Safe to call repeatedly: the flag stops
 * a second run, and ids are preserved so a partial re-run cannot duplicate.
 */
export async function migrateLegacy (legacy, shopId) {
  if (!legacy) return { migrated: false, reason: 'nothing_to_migrate' }

  const result = await withTransaction(
    [STORES.customers, STORES.transactions, STORES.audit],
    'readwrite',
    async (s) => {
      let customers = 0
      let transactions = 0

      for (const c of legacy.customers || []) {
        if (await s[STORES.customers].get(c.id)) continue
        await s[STORES.customers].add({
          id: c.id,
          shopId,
          name: c.name,
          nameKey: nameKey(c.name),
          phone: String(c.phone || '').replace(/[^\d+]/g, ''),
          lang: c.lang || legacy.lang || 'hi-IN',
          note: '',
          archived: false,
          createdAt: c.createdAt || Date.now()
        })
        customers++
      }

      for (const t of legacy.transactions || []) {
        if (await s[STORES.transactions].get(t.id)) continue
        if (!(await s[STORES.customers].get(t.customerId))) continue
        const amount = Number(t.amount)
        if (!Number.isFinite(amount) || amount <= 0) continue
        if (t.type !== 'credit' && t.type !== 'payment') continue

        await s[STORES.transactions].add({
          id: t.id,
          shopId,
          customerId: t.customerId,
          type: t.type,
          // v1 stored whole rupees.
          amountPaise: Math.round(amount * PAISE_PER_RUPEE),
          idempotencyKey: `legacy:${t.id}`,
          source: t.source === 'seed' ? 'demo' : (t.source || 'manual'),
          transcript: t.transcript || '',
          note: t.note || '',
          reversalOf: null,
          reversedBy: null,
          at: t.at || Date.now()
        })
        transactions++
      }

      await s[STORES.audit].add({
        id: newId('a'),
        shopId,
        action: 'migration.v1_imported',
        entityType: 'shop',
        entityId: shopId,
        before: null,
        after: null,
        meta: { customers, transactions },
        at: Date.now()
      })

      return { customers, transactions }
    }
  )

  await setMeta(MIGRATED_FLAG, { at: Date.now(), ...result })
  return { migrated: true, ...result }
}
