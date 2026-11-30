# Bolkhata 4.0 — Phase One audit

Carried out on the working tree at `~/Documents/projects/bolkhata`, commit
`3a4996f` (`Bolkhata 3.0 — Premium Voice-First Ledger`) plus three uncommitted
changes, before any 4.0 code was written.

## Verified baseline (measured, not assumed)

| Check | Result |
|---|---|
| `npm run test:ledger` | **83 passed, 0 failed** |
| `npm run test:unit` (parser) | **53 passed, 0 failed** |
| `npm run test:ui` (jsdom smoke) | **56 passed, 0 failed** |
| **Total** | **192 passed, 0 failed** — matches the 3.0 figure |
| `npm run build` | clean, 392 ms |
| Bundle | `index.js` 282.76 kB → **88.87 kB gzip**; `index.css` 33.61 kB → **7.40 kB gzip** |
| Chunks | **1** — no code splitting, no lazy loading |
| IndexedDB | `bolkhata`, `DB_VERSION = 1`, stores: shops, customers, transactions, audit, meta |

## Uncommitted work preserved

`git status` at audit time:

```
 M .gitignore      demo artefact rules + "Claude outputs/"
 M src/styles.css  .age-fill display:block; .section-link 44px tap target
?? demo/           YouTube demo package
```

All three are intentional and were left untouched.

## What already exists and is sound

- **`src/data/repository.js` is a real storage boundary.** Callers speak shops,
  customers and transactions; IndexedDB is never named above it. Idempotency,
  shop isolation, reversal-not-deletion and same-transaction audit writes are
  all enforced here rather than in the UI.
- **Integer paise throughout.** `money.js` rejects zero, negative, non-finite,
  sub-paise and absurd amounts. No float arithmetic anywhere in the ledger.
- **Atomic multi-store writes.** `withTransaction` resolves only after the IDB
  transaction actually commits, so "resolved" genuinely means "durably written".
- **Idempotency is enforced by a unique index**, not a check-then-write, so a
  double tap cannot race past it.
- **Append-only audit log.** Nothing in the app deletes from it.
- All five navigation destinations, the voice flow, PIN lock, backup/restore and
  the reminder log work against real stored rows.

## Gaps 4.0 has to close

1. **There is no backend.** No `api/` directory, no endpoints, no server-side
   validation, no health check. Everything is browser-local.
2. **There is no synchronisation architecture.** No outbox, no pending queue, no
   retry, no conflict detection — and so, correctly, no claim of multi-device sync.
3. **The repository boundary is a module, not a swappable port.** The comment
   promises an `HttpRepository` can be dropped in; nothing yet defines the
   interface it would have to satisfy.
4. **Domain rules live only on the client.** A server would have to duplicate
   `money.js`, which is how two validators drift apart.
5. **One bundle, no lazy loading.** Every screen, chart and sheet ships on first paint.
6. **No environment-variable, database-setup or API documentation.**
7. **Test gaps** against the 4.0 brief: concurrent transaction attempts, database
   failure paths, IDB schema migration, API input validation, API authorisation
   and shop isolation, dashboard aggregate calculations.

## Two defects found during the audit (both fixed in Phase One)

- **`tests/build-test.mjs` read CSS out of `dist/`** and picked whichever
  `.css` file was listed first. After a build that cannot empty its output
  directory, that is a *stale* stylesheet, so the UI suite would silently assert
  against old styles. It now bundles `src/styles.css` directly through the import
  in `main.jsx`, which also drops a `vite build` from the UI test path.
- **`npm run build` succeeded only once per checkout** in a sandbox where the
  project folder forbids deletion, because Vite empties `outDir` first. Not a
  defect in the app; recorded because it shapes how 4.0 was verified
  (production builds were run to a scratch `outDir`).

## Environment note

The project folder is mounted into a Linux VM while `node_modules` was installed
on macOS, so the native `rollup` and `esbuild` binaries did not match. The Linux
binaries were added with `npm i --no-save --no-package-lock`, which leaves
`package.json` and `package-lock.json` byte-identical and touches only the
git-ignored `node_modules`. `npm run build` on the Mac is unaffected.
