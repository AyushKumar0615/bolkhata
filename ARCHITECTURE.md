# Architecture changes: v1 → v2

What changed, and why. Written for whoever picks this up next.

## Summary

v1 was a client-side React app that wrote one JSON blob to `localStorage`.
It worked, but it could lose money: no duplicate prevention, undo was a hard
delete, and a failed write only logged a warning while the screen showed the
new balance.

v2 keeps the voice engine and the local-first stance, and replaces the storage
layer with something a shopkeeper can actually trust.

## 1. Storage: localStorage blob → IndexedDB

| | v1 | v2 |
|---|---|---|
| Store | one JSON string | 5 object stores with indexes |
| Write | re-serialise everything | append one row |
| Atomicity | none | real multi-store transactions |
| Failure | `console.warn`, UI diverges | error surfaced, memory untouched |
| Duplicate guard | none | unique index on `idempotencyKey` |

Stores: `shops`, `customers`, `transactions`, `audit`, `meta`.

## 2. Money: floats → integer paise

Every persisted amount is `amountPaise`, an integer. Rupees exist only for
display and speech. `money.js` validates at the boundary and rejects zero,
negative, sub-paise, non-finite and implausibly large values.

## 3. Mutation model: destructive → append-only

`undoTransaction` (hard delete) is gone. `reverseTransaction` appends an equal
and opposite row, points the original at it via `reversedBy`, and writes an
audit entry — all in one database transaction. Both rows stay visible in the
customer's history.

## 4. Idempotency

Each intended entry gets a UUID `idempotencyKey` when its draft is created and
reuses it on every save attempt. A **unique index** enforces uniqueness in the
database; a check-then-insert would race. A losing concurrent write catches the
constraint error and returns the winning row.

## 5. Audit log

Append-only `audit` store. Every shop, customer and transaction mutation writes
a row inside the same transaction as the change itself, with `before` and
`after` snapshots. Viewable in Settings. Nothing in the app deletes from it.

## 6. Shop isolation

Every customer and transaction carries a `shopId`. `recordTransaction` verifies
the customer belongs to the shop being written to, and refuses otherwise. This
is the boundary a future multi-shop or multi-device version will authenticate
against.

## 7. The repository seam

`src/data/repository.js` is the only file that knows about IndexedDB. It
exposes domain methods:

```
createShop, updateShop, listShops
createCustomer, updateCustomer, listCustomers
recordTransaction, reverseTransaction, listTransactions, findByIdempotencyKey
listAudit, appendAudit
```

`ledger.js` (the in-memory projection the UI reads) calls only these. **To add
Postgres and multi-device sync, write an `HttpRepository` with the same
methods.** Screens, the ledger projection and the voice engine do not change.

Pure domain logic (`signedTotal`, `oldestUnsettledCredit`, ageing, collection
stats) is already storage-agnostic and exported for testing.

## 8. Derived figures

Nothing is cached in a field that can drift. Balances, ageing, day summaries,
analytics and the dashboard are all computed from the transaction rows on
read. `useSyncExternalStore` keeps every screen on the same version.

## 9. Security

- PIN hashed with PBKDF2-SHA256, 210k iterations, random salt, via WebCrypto.
- Exponential back-off after 5 wrong attempts.
- Weak PINs (repeated digits, runs) rejected.
- **The PIN gates the UI; it does not encrypt storage.** Stated in Settings.

## 10. Migration

`migrate.js` imports a v1 `localStorage` khata on first run: rupees → paise,
invalid rows skipped, recorded in the audit log, flagged in `meta` so it runs
once. The original key is left in place as a fallback.

## 11. Demo data

`demoData.js` is never loaded automatically. It is a Settings action, every row
goes through the same validated write path as a real entry, and each is tagged
`source: 'demo'` and labelled in the UI.

## Known gaps

- No server, so no multi-device sync and no cross-device backup. The repository
  seam exists so this can be added without a rewrite.
- IndexedDB is not encrypted at rest.
- The in-memory projection loads all transactions for the shop at boot. Fine
  into the tens of thousands of rows; past that it wants paging or an
  incremental balance cache.


---

# Architecture changes: v2 → v3 (frontend)

v3 is a frontend redesign. **The data layer is unchanged** — `src/data/*` was
not edited, and all 83 ledger assertions pass untouched.

## What changed

| Area | Before | After |
|---|---|---|
| Design system | indigo/orange, ad-hoc values | forest/emerald/ivory tokens in `styles.css`, documented in `DESIGN.md` |
| Navigation | 4 tabs | Dashboard, Customers, centre mic, Activity, Reminders; sidebar ≥1024px |
| Dashboard | summary strip above the mic | its own screen with greeting, chart, dues, quick actions |
| Voice | mic + static bars | full stage, real `AnalyserNode` waveform, extraction preview, spoken-response banner |
| Analytics | fixed 14 days | 7/30/90-day ranges bucketed by day/week/month |
| Reminders | one template, no record | three tones, per-customer history, honest "opened" status |
| Settings | basic | voice preferences, shop profile, app info |

## New files

```
src/components/Navigation.jsx   bottom bar + sidebar, one source of truth
src/components/ui.jsx           AnimatedAmount, TrendBars, SplitBar, EmptyState, Skeleton
src/hooks/useAudioLevel.js      live mic levels via AnalyserNode
src/screens/DashboardScreen.jsx
src/data/reminders.js           templates + history, built on the audit store
DESIGN.md
```

## Reminder history without a schema change

Reminder events are written to the existing append-only `audit` store as
`reminder.opened`, rather than a new object store. No `DB_VERSION` bump, no
migration, and reminder records inherit the same immutability as financial
ones.

## Navigation ids

Nav items carry a stable `data-nav` attribute. Tests select by that rather
than by index or label text, so reordering destinations or switching language
cannot silently break them.

## One real bug fixed along the way

Introducing the `.shell-main` wrapper (needed for the desktop sidebar) left
`.scroll { flex: 1 }` without a flex parent on phones, because `.shell-main`
was only given flex properties inside the `min-width: 1024px` media query.
`.shell-main` is now a flex column at every width, and the UI suite asserts
the scroll area still lives inside it.

---

# Architecture changes: v3 → v4 (backend and sync)

v3 was a complete frontend. v4 adds the parts a frontend cannot have on its
own: a server that enforces the same rules, a queue that survives a dead
network, and a merge that refuses to lose money. The IndexedDB layer is
untouched as the source of truth.

## Summary

| | v3 | v4 |
|---|---|---|
| Server | none | 6 endpoints on Vercel functions |
| Validation | browser only | one shared module, both sides |
| Analytics | computed in `ledger.js` | computed in `shared/projections.js`, used by both |
| Offline writes | written locally, nowhere to send | durable outbox, replayed idempotently |
| Schema | `DB_VERSION 1` | `DB_VERSION 2` (adds `outbox`, additive only) |
| First-paint JS | 282.76 kB (88.87 kB gzip) | 239.24 kB (77.75 kB gzip), 5 lazy chunks |
| Assertions | 192 | 454 |

## 1. One rule set, two runtimes

The server does not re-implement the ledger's rules; it imports them.

```
shared/money.js        integer paise, the same errors on both sides
shared/txn-rules.js    what a valid entry is
shared/ids.js          id generation and the customer name key
shared/projections.js  every derived figure the app shows
```

`src/data/money.js` and `src/data/ids.js` are now one-line re-exports, so none
of the sixteen modules that import money had to change, and `MoneyError` stays
one class whichever path imports it.

This matters more than it looks. A ledger with two validators eventually has two
answers about what a valid amount is, and the one that disagrees is the one
nobody tested. The same applies to analytics: `/api/analytics` and the dashboard
call the same functions, so a figure that differs between them means the rows
differ, not the arithmetic.

## 2. The server

```
api/
  _lib/http.js            method routing, JSON parsing, central error mapping
  _lib/auth.js            HMAC device tokens, shop scoping
  _lib/store.js           the storage port + driver selection
  _lib/store-memory.js    reference driver, durable: false
  _lib/store-postgres.js  real driver, injectable SQL executor
  _lib/service.js         the financial rules, server side
  _lib/schema.sql         applied deliberately, never auto-migrated
  health|customers|transactions|repayments|analytics|reminders.js
```

Three decisions worth recording:

**Closed by default.** No `SYNC_SECRET` means every data endpoint returns 503.
An unconfigured deployment is not an open one.

**The shop comes from the token, never the body.** Every endpoint calls
`requireShop(req)` and uses that id. A `shopId` in the request is ignored, and a
test asserts it.

**The memory driver says what it is.** `/api/health` reports
`durable: false` and explains that rows vanish when the instance recycles. The
client refuses to enable sync unless health reports *both* a configured secret
and a durable store, so the app can never tell a shopkeeper their khata is safe
on a server that cannot keep it.

## 3. The outbox

`src/sync/outbox.js`, stored in IndexedDB at `DB_VERSION 2`.

The one rule that makes it worth having: **an outbox row is written in the same
IndexedDB transaction as the ledger row it describes.** Either both land or
neither does. Enqueueing afterwards would mean a crash in between leaves either
an entry the server never hears about or — far worse — a queued op for a
transaction that was never saved, which on replay would invent money.

It is empty on a device that has never turned sync on. `enqueueInto` returns
immediately unless the engine has set its flag, so the cost to the vast majority
of users is one boolean check per write. Turning sync on later backfills from
the existing rows, which is safe because every transaction already carries an
idempotency key.

Retries back off 5s, 10s, 20s … capped at 30 minutes. A 4xx is permanent — the
same bytes will be refused identically — so that op is *blocked* rather than
retried for ever, and the rest of the queue still drains. A 401 is different: the
credential is wrong, not the op, so sync reports an auth failure and leaves
everything queued for after the token is fixed.

### A bug the tests caught

Ordering was originally `createdAt`, i.e. `Date.now()`. Three entries confirmed
in one burst land in the same millisecond, and sorting on equal keys is
arbitrary — in testing it came out *reversed*, which would have pushed a payment
to the server ahead of the credit it settles and left the shop's balance briefly
wrong. Rows now carry a strictly increasing `seq`.

## 4. Merge: the function that could lose money

`classifyTransaction(remote, local)` decides what a pull does with each row, and
it is pure so every branch can be exercised.

| Situation | What happens |
|---|---|
| Row not seen here | insert |
| Identical | skip |
| Same idempotency key, different id | **conflict** — both devices wrote the same intended entry |
| Same id, different amount/type/customer | **conflict** — neither copy is touched |
| Remote knows of a reversal we do not | apply the pointer (null → id only) |
| Two different reversals of one row | **conflict** |

A pull never overwrites a financial row. The only field it can change is
`reversedBy`, and only from null, which adds information and removes none.
Anything else that cannot be merged without losing data is recorded as a
conflict, written to the audit log, and shown on the Sync screen. Local wins by
default, because the device holding the shopkeeper's own typing is the one whose
copy they can actually check.

Rows belonging to another shop are dropped on arrival.

## 5. Schema migration

`DB_VERSION 1 → 2` creates one empty object store and stops. No existing store
is touched, no row is rewritten, nothing is dropped. A ledger created by 2.0 or
3.0 opens in 4.0 with every transaction intact.

`tests/sync.test.js` builds a version-1 database by hand, with real rows in it,
then opens it with the 4.0 code and asserts every amount, transcript and audit
row survived to the paise. An upgrade that rewrote financial rows would be the
most dangerous code in this repository; this one is nine lines.

## 6. Code splitting

The dashboard and voice screens load eagerly — making a shopkeeper wait for a
chunk after pressing the mic is the one delay this app cannot afford. Khata,
Hisaab, Yaad, Settings and the customer sheet are lazy, reached by a deliberate
tap that is long enough to fetch a chunk on a slow connection.

`getVoicePrefs` moved to `src/lib/voicePrefs.js`: App.jsx reads it on every
saved entry, and importing it from the settings screen would have pulled the
largest screen in the app back into the first chunk.

## 7. Three tap targets below the floor

Found by measuring computed styles through the cascade, not by looking:

- `.lang` — 32px. The language switcher, four segments in the header.
- `.btn-sm` — 38px. "Small" referred to the type, not the tap area; it is the
  button that adds a customer.
- `.chip` — 36px. The example prompts on the voice screen, which is the screen
  designed to be used without looking at it closely.

All three are now 44px. `.lang` changed height only, so the four segments occupy
exactly the same horizontal space and nothing in the header reflows.

An earlier attempt extended `.lang` with a transparent `::after` overlay — a
legitimate browser technique, but one jsdom cannot resolve, and a fix the test
suite cannot see is a fix nobody can check. The rule was made plainly 44px.

## Known limitations

These are real and are not worked around anywhere in the code or the UI.

1. **The PIN still does not encrypt anything.** It gates the UI. The ledger —
   and a stored device token — are readable through developer tools either way.
2. **A device token is a bearer credential.** There are no user accounts.
   Revocation is coarse: `SYNC_TOKENS_VALID_FROM` refuses every token issued
   before an instant, rather than one device's.
3. **Neon's adapter is the one unproven link.** The SQL, the schema and the
   driver are verified against a real PostgreSQL 16.15 server; what has not
   been exercised is `@neondatabase/serverless` and its HTTP transport.
4. **Sync is not a backup.** The JSON export is. The Sync screen says this.

## 8. Two defects closed in final QA

**The audit write was not atomic with the transaction write.** The server
inserted the transaction and then appended the audit row. If the audit write
failed, the endpoint returned an error — but the transaction was already
stored, so a retry with the same idempotency key reported success and the row
lived on with no audit trail and nothing to notice it.

Both drivers now write the pair as one indivisible operation. On Postgres that
is a single statement built from data-modifying CTEs, which is one implicit
transaction:

```sql
WITH ins AS (INSERT INTO transactions ... ON CONFLICT DO NOTHING RETURNING *),
     aud AS (INSERT INTO audit ... WHERE EXISTS (SELECT 1 FROM ins) RETURNING 1)
SELECT ins.*, (SELECT count(*) FROM aud)::int AS audit_rows FROM ins
```

If the audit insert fails, the transaction insert rolls back with it. The
driver also asserts `audit_rows = 1` so that a future edit breaking the
coupling fails loudly rather than silently shipping untraced money. The memory
driver does the same in one synchronous block and unwinds by hand on throw.
Reversals follow the same shape across three CTEs.

**The database did not enforce shop isolation.** `transactions.customer_id`
referenced `customers(id)` alone, so a row whose `shop_id` disagreed with its
customer's shop was storable; isolation rested entirely on the service layer
remembering to check. `schema.sql` now carries a composite foreign key on
`(shop_id, customer_id)`, making such a row impossible at the database.

Found by replacing a tautological assertion in the verification script — the
old one asserted `err === null || err !== null`, which cannot fail.

## 9. The Postgres driver, verified for real

`tools/verify-postgres.mjs` applies `schema.sql` to a live server and runs 50
assertions against it. Not a mock and not an emulator: PostgreSQL 16.15.

It covers the atomic transaction+audit write; a replayed idempotency key
returning the first row and writing no second audit entry; **three genuinely
concurrent** writes of one key resolving to one row; the atomic reversal
linking the original in the same statement; rollback of both writes when the
audit insert violates its primary key; the `CHECK` that refuses a non-positive
amount even if validation is bypassed; the foreign keys; and a customer named
`'; DROP TABLE transactions; --` being stored literally with the table intact.

The script TRUNCATEs every table, so it refuses any database whose name does
not contain `test`.

## 10. Staged key rotation

Replacing `SYNC_SECRET` used to lock out every device of every shop at once.
The server now accepts `SYNC_SECRET_PREVIOUS` for verification while signing
only with `SYNC_SECRET`, so a rotation is: copy the old value aside, set the
new one, re-enrol devices at leisure, then remove the old value. A token that
verified only against the previous secret is reported `stale`, and every
response to that device carries `X-Bolkhata-Token-Rotate: required` — without
that signal a rotation looks fine until the day the old secret is removed.

`SYNC_TOKENS_VALID_FROM` revokes tokens issued before an instant without
touching the signing secret, which is what a lost phone needs rather than a
rotation. Tokens now carry `issuedAt` for exactly this comparison, and a shop
id containing a dot is refused at mint time because the token is
dot-delimited.
