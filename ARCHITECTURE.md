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
