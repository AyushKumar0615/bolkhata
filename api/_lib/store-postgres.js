/**
 * store-postgres.js — the durable driver.
 *
 * Selected only when `DATABASE_URL` is set. Nothing here provisions anything;
 * the database has to exist already and `schema.sql` has to have been applied.
 *
 * The SQL executor is injectable:
 *
 *     createPostgresStore(url, { exec })
 *
 * where `exec(text, params) -> Promise<rows[]>`. That is the whole contract.
 * Tests pass a fake executor and assert on the statements and parameters, which
 * is how the row mapping and the conflict handling below are covered without a
 * live database. In production `exec` is built by `defaultExecutor`, which
 * lazily imports `@neondatabase/serverless` — a free, Vercel-compatible driver
 * that speaks Postgres over HTTP, so it works in a serverless function where a
 * long-lived TCP pool does not.
 *
 * Every statement is parameterised. There is no string interpolation of values
 * anywhere in this file, so a customer called `'; DROP TABLE` is just a name.
 */

import { ServiceError } from './http.js'

/* ---------------------------------------------------------------- *
 * Row mapping — snake_case in the database, camelCase in the app
 * ---------------------------------------------------------------- */

const num = (v) => (v === null || v === undefined ? v : Number(v))

const toShop = (r) => r && ({
  id: r.id, name: r.name, ownerName: r.owner_name, lang: r.lang, createdAt: num(r.created_at)
})

const toCustomer = (r) => r && ({
  id: r.id, shopId: r.shop_id, name: r.name, nameKey: r.name_key, phone: r.phone,
  lang: r.lang, note: r.note, archived: Boolean(r.archived), createdAt: num(r.created_at)
})

const toTxn = (r) => r && ({
  id: r.id, shopId: r.shop_id, customerId: r.customer_id, type: r.type,
  // BIGINT comes back as a string from most drivers. Number() is exact up to
  // 2^53 paise, which is ~₹90 trillion; MAX_PAISE caps a single entry far below.
  amountPaise: num(r.amount_paise),
  idempotencyKey: r.idempotency_key, source: r.source, transcript: r.transcript,
  note: r.note, reversalOf: r.reversal_of, reversedBy: r.reversed_by, at: num(r.at)
})

const toAudit = (r) => r && ({
  id: r.id, shopId: r.shop_id, action: r.action, entityType: r.entity_type,
  entityId: r.entity_id, before: r.before_json, after: r.after_json,
  meta: r.meta_json, at: num(r.at)
})

const toReminder = (r) => r && ({
  id: r.id, shopId: r.shop_id, customerId: r.customer_id, action: r.action,
  tone: r.tone, message: r.message, at: num(r.at)
})

/* ---------------------------------------------------------------- *
 * Default executor
 * ---------------------------------------------------------------- */

async function defaultExecutor (url) {
  let neon
  try {
    // The specifier is a variable on purpose. A literal here is resolved at
    // build time, so a bundler that cannot find a package nobody has installed
    // yet can fail the whole deployment over an optional dependency. Through a
    // variable it stays a genuine runtime import, and the catch below turns a
    // missing package into an actionable message instead of a crash.
    const driver = '@neondatabase/serverless'
    ;({ neon } = await import(/* @vite-ignore */ driver))
  } catch {
    throw new ServiceError(
      'DATABASE_URL is set but the Postgres driver is not installed. ' +
      'Run: npm i @neondatabase/serverless',
      'driver_missing', 500
    )
  }
  const sql = neon(url)
  return (text, params = []) => sql(text, params)
}

/* ---------------------------------------------------------------- *
 * Driver
 * ---------------------------------------------------------------- */

export async function createPostgresStore (url, { exec } = {}) {
  if (!url) throw new ServiceError('DATABASE_URL is empty', 'database_url_missing', 500)
  const run = exec || await defaultExecutor(url)
  const one = async (text, params) => (await run(text, params))[0] ?? null

  return {
    name: 'postgres',
    durable: true,

    /**
     * Confirm the schema is there rather than creating it.
     *
     * Auto-migrating on a cold start means an unlucky concurrent deploy can run
     * DDL twice against a live ledger. `schema.sql` is applied deliberately,
     * once, by whoever owns the database.
     */
    async init () {
      const row = await one(
        `SELECT COUNT(*)::int AS n FROM information_schema.tables
          WHERE table_schema = 'public'
            AND table_name IN ('shops','customers','transactions','audit','reminders')`
      )
      if (!row || row.n < 5) {
        throw new ServiceError(
          'The Bolkhata schema is not present in this database. Apply api/_lib/schema.sql first.',
          'schema_missing', 500
        )
      }
    },

    async getShop (shopId) {
      return toShop(await one('SELECT * FROM shops WHERE id = $1', [shopId]))
    },

    async upsertShop (shop) {
      return toShop(await one(
        `INSERT INTO shops (id, name, owner_name, lang, created_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO UPDATE
           SET name = EXCLUDED.name, owner_name = EXCLUDED.owner_name, lang = EXCLUDED.lang
         RETURNING *`,
        [shop.id, shop.name, shop.ownerName || '', shop.lang || 'hi-IN', shop.createdAt || Date.now()]
      ))
    },

    async getCustomer (shopId, id) {
      return toCustomer(await one('SELECT * FROM customers WHERE shop_id = $1 AND id = $2', [shopId, id]))
    },

    async listCustomers (shopId) {
      return (await run('SELECT * FROM customers WHERE shop_id = $1 ORDER BY created_at', [shopId])).map(toCustomer)
    },

    async upsertCustomer (c) {
      return toCustomer(await one(
        `INSERT INTO customers (id, shop_id, name, name_key, phone, lang, note, archived, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (id) DO UPDATE
           SET name = EXCLUDED.name, name_key = EXCLUDED.name_key, phone = EXCLUDED.phone,
               lang = EXCLUDED.lang, note = EXCLUDED.note, archived = EXCLUDED.archived
         RETURNING *`,
        [c.id, c.shopId, c.name, c.nameKey, c.phone || '', c.lang || 'hi-IN',
          c.note || '', Boolean(c.archived), c.createdAt || Date.now()]
      ))
    },

    async findCustomerByNameKey (shopId, nameKey) {
      return toCustomer(await one(
        'SELECT * FROM customers WHERE shop_id = $1 AND name_key = $2', [shopId, nameKey]
      ))
    },

    async listTransactions (shopId, { since = 0, limit = 5000 } = {}) {
      return (await run(
        'SELECT * FROM transactions WHERE shop_id = $1 AND at >= $2 ORDER BY at LIMIT $3',
        [shopId, since, limit]
      )).map(toTxn)
    },

    async getTransaction (shopId, id) {
      return toTxn(await one('SELECT * FROM transactions WHERE shop_id = $1 AND id = $2', [shopId, id]))
    },

    async findByIdempotencyKey (shopId, key) {
      return toTxn(await one(
        'SELECT * FROM transactions WHERE shop_id = $1 AND idempotency_key = $2', [shopId, String(key)]
      ))
    },

    /**
     * Insert, or hand back the row that already owns this idempotency key.
     *
     * `ON CONFLICT DO NOTHING RETURNING *` returns nothing when the unique
     * index rejects the insert, which is exactly the signal that someone else
     * got there first. The follow-up SELECT then returns the winner, so two
     * concurrent retries both resolve to the same single row.
     */
    async insertTransaction (t) {
      const inserted = await one(
        `INSERT INTO transactions
           (id, shop_id, customer_id, type, amount_paise, idempotency_key,
            source, transcript, note, reversal_of, reversed_by, at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (shop_id, idempotency_key) DO NOTHING
         RETURNING *`,
        [t.id, t.shopId, t.customerId, t.type, t.amountPaise, t.idempotencyKey,
          t.source || 'api', t.transcript || '', t.note || '',
          t.reversalOf || null, t.reversedBy || null, t.at]
      )
      if (inserted) return { transaction: toTxn(inserted), duplicate: false }

      const existing = await this.findByIdempotencyKey(t.shopId, t.idempotencyKey)
      if (!existing) {
        // The insert was refused but no row holds the key: that is a different
        // constraint (a missing customer, a non-positive amount), not a replay.
        throw new ServiceError('The transaction was rejected by the database', 'write_rejected', 409)
      }
      return { transaction: existing, duplicate: true }
    },

    /**
     * Insert a transaction and its audit row in ONE statement.
     *
     * A single statement is a single implicit transaction in Postgres, so the
     * two data-modifying CTEs below either both commit or neither does. If the
     * audit insert fails for any reason, the transaction insert is rolled back
     * with it and the caller gets an error — which is the whole point: a
     * financial row must never be reported saved when its audit trail was not.
     *
     * `aud` selects from `ins`, so it writes only when a row was actually
     * inserted. On an idempotency conflict `ins` returns nothing, `aud` writes
     * nothing, and the follow-up SELECT returns the row that won.
     */
    async insertTransactionWithAudit (t, audit) {
      const row = await one(
        `WITH ins AS (
           INSERT INTO transactions
             (id, shop_id, customer_id, type, amount_paise, idempotency_key,
              source, transcript, note, reversal_of, reversed_by, at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           ON CONFLICT (shop_id, idempotency_key) DO NOTHING
           RETURNING *
         ), aud AS (
           INSERT INTO audit
             (id, shop_id, action, entity_type, entity_id, before_json, after_json, meta_json, at)
           SELECT $13,$14,$15,$16,$17,$18::jsonb,$19::jsonb,$20::jsonb,$21
           WHERE EXISTS (SELECT 1 FROM ins)
           RETURNING 1
         )
         SELECT ins.*, (SELECT count(*) FROM aud)::int AS audit_rows FROM ins`,
        [t.id, t.shopId, t.customerId, t.type, t.amountPaise, t.idempotencyKey,
          t.source || 'api', t.transcript || '', t.note || '',
          t.reversalOf || null, t.reversedBy || null, t.at,
          audit.id, audit.shopId, audit.action, audit.entityType, audit.entityId,
          JSON.stringify(audit.before ?? null), JSON.stringify(audit.after ?? null),
          JSON.stringify(audit.meta ?? null), audit.at]
      )

      if (!row) {
        const existing = await this.findByIdempotencyKey(t.shopId, t.idempotencyKey)
        if (!existing) {
          throw new ServiceError('The transaction was rejected by the database', 'write_rejected', 409)
        }
        return { transaction: existing, duplicate: true }
      }
      if (row.audit_rows !== 1) {
        // Cannot happen while the CTE above is intact; asserted so that a
        // future edit which breaks the coupling fails loudly instead of
        // silently shipping transactions with no audit trail.
        throw new ServiceError('The audit row was not written with the transaction', 'audit_missing', 500)
      }
      return { transaction: toTxn(row), duplicate: false }
    },

    /**
     * Append a reversal, point the original at it, and audit — one statement.
     *
     * `upd` is gated on `ins` having produced a row, so a reversal that lost an
     * idempotency race cannot leave the original pointing at a row that was
     * never inserted. All three CTEs share one implicit transaction.
     */
    async applyReversal ({ reversal: r, originalId, shopId, audit }) {
      const row = await one(
        `WITH ins AS (
           INSERT INTO transactions
             (id, shop_id, customer_id, type, amount_paise, idempotency_key,
              source, transcript, note, reversal_of, reversed_by, at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NULL,$11)
           ON CONFLICT (shop_id, idempotency_key) DO NOTHING
           RETURNING *
         ), upd AS (
           UPDATE transactions SET reversed_by = $1
            WHERE shop_id = $2 AND id = $12 AND reversed_by IS NULL
              AND EXISTS (SELECT 1 FROM ins)
            RETURNING *
         ), aud AS (
           INSERT INTO audit
             (id, shop_id, action, entity_type, entity_id, before_json, after_json, meta_json, at)
           SELECT $13,$14,$15,$16,$17,$18::jsonb,$19::jsonb,$20::jsonb,$21
           WHERE EXISTS (SELECT 1 FROM upd)
           RETURNING 1
         )
         SELECT (SELECT row_to_json(ins) FROM ins) AS reversal,
                (SELECT row_to_json(upd) FROM upd) AS original,
                (SELECT count(*) FROM aud)::int   AS audit_rows`,
        [r.id, shopId, r.customerId, r.type, r.amountPaise, r.idempotencyKey,
          r.source || 'reversal', r.transcript || '', r.note || '', r.reversalOf, r.at,
          originalId,
          audit.id, audit.shopId, audit.action, audit.entityType, audit.entityId,
          JSON.stringify(audit.before ?? null), JSON.stringify(audit.after ?? null),
          JSON.stringify(audit.meta ?? null), audit.at]
      )

      if (!row || !row.reversal) {
        const existing = await this.findByIdempotencyKey(shopId, r.idempotencyKey)
        if (existing) {
          return { reversal: existing, original: await this.getTransaction(shopId, originalId), duplicate: true }
        }
        throw new ServiceError('The reversal was rejected by the database', 'write_rejected', 409)
      }
      if (!row.original) {
        throw new ServiceError('The original transaction could not be marked reversed', 'reversal_not_linked', 409)
      }
      if (row.audit_rows !== 1) {
        throw new ServiceError('The audit row was not written with the reversal', 'audit_missing', 500)
      }
      return { reversal: toTxn(row.reversal), original: toTxn(row.original), duplicate: false }
    },

    /** The only UPDATE in the app, and it refuses to overwrite an existing pointer. */
    async markReversed (shopId, id, reversalId) {
      return toTxn(await one(
        `UPDATE transactions SET reversed_by = $3
          WHERE shop_id = $1 AND id = $2 AND reversed_by IS NULL
          RETURNING *`,
        [shopId, id, reversalId]
      ))
    },

    async appendAudit (row) {
      return toAudit(await one(
        `INSERT INTO audit (id, shop_id, action, entity_type, entity_id, before_json, after_json, meta_json, at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [row.id, row.shopId, row.action, row.entityType, row.entityId,
          JSON.stringify(row.before ?? null), JSON.stringify(row.after ?? null),
          JSON.stringify(row.meta ?? null), row.at]
      ))
    },

    async listAudit (shopId, limit = 500) {
      return (await run(
        'SELECT * FROM audit WHERE shop_id = $1 ORDER BY at DESC LIMIT $2', [shopId, limit]
      )).map(toAudit)
    },

    async appendReminder (row) {
      return toReminder(await one(
        `INSERT INTO reminders (id, shop_id, customer_id, action, tone, message, at)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [row.id, row.shopId, row.customerId, row.action, row.tone || 'gentle', row.message || '', row.at]
      ))
    },

    async listReminders (shopId, limit = 200) {
      return (await run(
        'SELECT * FROM reminders WHERE shop_id = $1 ORDER BY at DESC LIMIT $2', [shopId, limit]
      )).map(toReminder)
    }
  }
}
