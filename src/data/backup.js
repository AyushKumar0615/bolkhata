/**
 * backup.js — export and restore the whole khata as one JSON file.
 *
 * This is the owner's escape hatch. The data lives on one device, so without
 * an export a cracked screen means the credit book is gone. The file is
 * plain JSON on purpose: it can be opened, read and checked by a person, or
 * loaded into a spreadsheet, without this app.
 *
 * Restore is additive and idempotent — rows already present (by id, or by
 * idempotency key for transactions) are skipped rather than duplicated, so
 * restoring the same file twice does not double anyone's debt.
 */

import { STORES, withTransaction } from './db.js'
import * as repo from './repository.js'
import { formatPaise } from './money.js'

export const BACKUP_FORMAT = 'bolkhata.backup'
export const BACKUP_VERSION = 1

export async function exportBackup (shopId) {
  const [shops, customers, transactions, audit] = await Promise.all([
    repo.listShops(),
    repo.listCustomers(shopId),
    repo.listTransactions(shopId),
    repo.listAudit(shopId, 5000)
  ])

  const shop = shops.find((s) => s.id === shopId) || null

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    shop,
    customers,
    transactions,
    audit,
    counts: {
      customers: customers.length,
      transactions: transactions.length,
      audit: audit.length
    }
  }
}

export function backupToBlob (backup) {
  return new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
}

export function backupFilename (shop) {
  const name = (shop?.name || 'bolkhata').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const d = new Date()
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return `${name}-khata-${stamp}.json`
}

/** Checks a parsed file is actually one of ours before touching the database. */
export function validateBackup (data) {
  if (!data || typeof data !== 'object') return 'That file is not valid JSON'
  if (data.format !== BACKUP_FORMAT) return 'That file is not a Bolkhata backup'
  if (data.version > BACKUP_VERSION) return 'That backup is from a newer version of Bolkhata'
  if (!Array.isArray(data.customers) || !Array.isArray(data.transactions)) {
    return 'That backup is missing its customer or transaction records'
  }
  for (const t of data.transactions) {
    if (!Number.isInteger(t.amountPaise) || t.amountPaise <= 0) {
      return 'That backup contains an invalid transaction amount'
    }
    if (t.type !== 'credit' && t.type !== 'payment') {
      return 'That backup contains an unknown transaction type'
    }
  }
  return null
}

/**
 * Restore into the given shop. Returns what was added and what was skipped.
 * Runs in a single database transaction, so a failure part-way leaves the
 * khata exactly as it was.
 */
export async function restoreBackup (data, { shopId }) {
  const problem = validateBackup(data)
  if (problem) throw new Error(problem)

  return withTransaction(
    [STORES.customers, STORES.transactions, STORES.audit],
    'readwrite',
    async (s) => {
      const added = { customers: 0, transactions: 0 }
      const skipped = { customers: 0, transactions: 0 }

      // Old id → id in this database, so transactions re-point correctly
      // even when a customer already existed here under a different id.
      const idMap = new Map()

      for (const c of data.customers) {
        const existingById = await s[STORES.customers].get(c.id)
        if (existingById) {
          idMap.set(c.id, existingById.id)
          skipped.customers++
          continue
        }
        const existingByName = await s[STORES.customers]
          .index('shopId_name').get([shopId, c.nameKey])
        if (existingByName) {
          idMap.set(c.id, existingByName.id)
          skipped.customers++
          continue
        }
        const row = { ...c, shopId }
        await s[STORES.customers].add(row)
        idMap.set(c.id, row.id)
        added.customers++
      }

      for (const t of data.transactions) {
        const byKey = t.idempotencyKey
          ? await s[STORES.transactions].index('idempotencyKey').get(t.idempotencyKey)
          : null
        if (byKey) { skipped.transactions++; continue }
        if (await s[STORES.transactions].get(t.id)) { skipped.transactions++; continue }

        const customerId = idMap.get(t.customerId) || t.customerId
        if (!(await s[STORES.customers].get(customerId))) { skipped.transactions++; continue }

        await s[STORES.transactions].add({ ...t, shopId, customerId })
        added.transactions++
      }

      await s[STORES.audit].add({
        id: 'a_' + Math.random().toString(36).slice(2) + Date.now().toString(36),
        shopId,
        action: 'backup.restored',
        entityType: 'shop',
        entityId: shopId,
        before: null,
        after: null,
        meta: { added, skipped, exportedAt: data.exportedAt },
        at: Date.now()
      })

      return { added, skipped }
    }
  )
}

/** Human-readable CSV of transactions, for a shopkeeper's accountant. */
export function transactionsToCsv (transactions, customers) {
  const nameById = new Map(customers.map((c) => [c.id, c.name]))
  const rows = [['Date', 'Time', 'Customer', 'Type', 'Amount', 'Note', 'Source', 'Reversed']]
  for (const t of [...transactions].sort((a, b) => a.at - b.at)) {
    const d = new Date(t.at)
    rows.push([
      d.toLocaleDateString('en-IN'),
      d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
      nameById.get(t.customerId) || t.customerId,
      t.type === 'credit' ? 'Credit given' : 'Payment received',
      formatPaise(t.amountPaise, { withSymbol: false, forceDecimals: true }),
      t.note || '',
      t.source || '',
      t.reversedBy ? 'yes' : ''
    ])
  }
  return rows
    .map((r) => r.map((cell) => {
      const v = String(cell ?? '')
      return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
    }).join(','))
    .join('\n')
}
