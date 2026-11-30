# Bolkhata API

The browser app works with no server at all. This API exists so a shop that
wants its ledger on a server can have one — and so that if it ever does, the
server enforces the same financial rules the browser does rather than trusting
whatever a client sends.

Read this first: **a deployment with no database and no secret is closed, not
open.** Every data endpoint refuses until both are configured. The app will not
describe a ledger as backed up on a server that has said it cannot store rows.

---

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | What this deployment is. No token needed. |
| `GET` | `/api/customers` | List this shop's customers |
| `POST` | `/api/customers` | Create one (idempotent on the normalised name) |
| `PATCH` | `/api/customers?id=…` | Update one |
| `GET` | `/api/transactions?since=…` | List this shop's transactions |
| `POST` | `/api/transactions` | Append a credit |
| `POST` | `/api/repayments` | Append a payment |
| `POST` | `/api/repayments?reverse=…` | Append a reversal of a transaction |
| `GET` | `/api/analytics` | Figures, computed from rows on request |
| `GET` | `/api/reminders` | The reminder log |
| `POST` | `/api/reminders` | Record that a reminder was prepared or opened |

There is no `DELETE` anywhere. Nothing in Bolkhata is ever deleted; a mistake is
corrected by appending a reversal, and both rows stay visible.

### Shape

Success is `{ "ok": true, … }`. Failure is:

```json
{ "ok": false, "error": { "code": "amount_zero", "message": "Amount must be more than zero", "field": "amount" } }
```

The `code` is stable and is the same string the browser's own validator
produces, because both come from `shared/txn-rules.js`.

### Authentication

`Authorization: Bearer <device token>` on every endpoint except `/api/health`.

A device token is `<shopId>.<expiry>.<HMAC-SHA256>`, signed with `SYNC_SECRET`.
It names exactly one shop, and every endpoint takes the shop from the token and
ignores any `shopId` in the body. A token for shop A cannot read or write shop
B's rows by any route; `tests/api.test.js` asserts this for each endpoint.

A token is `<shopId>.<issuedAt>.<expiry>.<HMAC-SHA256>`. There is deliberately
**no endpoint that issues tokens**: an issuing endpoint is the first thing worth
attacking, and enrolling a device happens about once a year. Mint one on a
machine that holds the secret:

```bash
node tools/mint-token.mjs --new-secret        # generate a SYNC_SECRET
SYNC_SECRET=<secret> node tools/mint-token.mjs shop_abc123 365
```

Then paste the token into **Settings → Server sync** on the device.

### Rotating the secret

Replacing `SYNC_SECRET` outright locks out **every device of every shop at the
same moment**. Rotation is therefore staged, and the server accepts two secrets
during the changeover:

1. Copy the current value of `SYNC_SECRET` into `SYNC_SECRET_PREVIOUS`.
2. Put the new value into `SYNC_SECRET`.
   Every existing token keeps working — it verifies against the previous secret.
   `/api/health` now reports `auth.rotating: true`, and every response to a
   device still on an old token carries `X-Bolkhata-Token-Rotate: required`.
3. Re-mint a token per shop and re-enrol the devices, at whatever pace suits.
4. Remove `SYNC_SECRET_PREVIOUS`. Old tokens stop; re-enrolled ones continue.

Never skip step 1. The header in step 2 is the whole point: without it, a
rotation looks fine until the day the old secret is removed, and then every
shop fails at once with no warning.

### Revoking without rotating

A lost phone is not a leaked secret, and rotating for one device would force
every other device to re-enrol. Set `SYNC_TOKENS_VALID_FROM` to an epoch-
milliseconds instant instead: every token issued before it is refused with
`token_revoked`, whatever signed it. Re-mint for the devices you still trust —
tokens minted after the cutoff are unaffected.

A token's `issuedAt` is what this compares against, which is why it is in the
token at all.

### Expiry

Tokens default to 365 days. That is long for a bearer credential and short for
a shopkeeper who should not be re-enrolling a till. Pass a shorter TTL as the
second argument when the deployment warrants it:

```bash
SYNC_SECRET=<secret> node tools/mint-token.mjs shop_abc123 30
```

The token is a credential. The device stores it in IndexedDB alongside the
ledger — the PIN does not encrypt it, because the PIN does not encrypt
anything (see "Security" below). Treat a device holding a token the way you
would treat a shop's keys.

### Idempotency

Every financial write requires an `idempotencyKey` generated once, when the
entry is drafted, and reused on every retry. Posting the same key twice returns
the row written the first time with `"duplicate": true` and HTTP 200 — not an
error, and not a second row. This is what makes it safe for a phone that lost
signal mid-request to simply try again.

On Postgres the guarantee is a unique index on `(shop_id, idempotency_key)`, so
two concurrent retries cannot both insert; the loser's `ON CONFLICT DO NOTHING`
returns no row and the driver then reads back the winner. This is verified
against a real PostgreSQL server, not a mock — see "Verifying the driver" below.

### The transaction and its audit row are one write

A financial row is never stored without the audit entry that explains it. On
Postgres both are written by a **single statement** using data-modifying CTEs,
which is one implicit transaction: if the audit insert fails, the transaction
insert rolls back with it and the API returns an error rather than reporting a
save that left no trace. The memory driver does the same in one synchronous
block and unwinds by hand if the audit append throws.

Earlier builds appended the audit row afterwards. That left a window in which a
transaction could exist with no audit trail and nothing to notice it.

---

## Storage drivers

Selected by environment, never by request.

### `memory` — the default

No `DATABASE_URL`, so rows live in one serverless instance's Map.
`/api/health` reports `"durable": false` and says in words that rows are lost
when the instance recycles. **This is not storage and the app will not enable
sync against it.** It exists so the API is runnable and testable with nothing
provisioned.

### `postgres` — when `DATABASE_URL` is set

Durable. Requires two things first:

1. A Postgres database. [Neon](https://neon.tech) has a free tier that works on
   Vercel's Hobby plan and speaks Postgres over HTTP, which a serverless
   function needs — a long-lived TCP pool does not survive between invocations.
   Free-tier limits at the time of writing: 0.5 GB of storage and one project.
   A shop's ledger is a few hundred kilobytes a year, so the binding limit is
   the project count, not the size.
2. The schema applied once, deliberately:
   ```bash
   psql "$DATABASE_URL" -f api/_lib/schema.sql
   ```
   The driver *verifies* the schema on first use and refuses to run without it.
   It does not create tables itself: auto-migrating on a cold start means an
   unlucky concurrent deploy can run DDL twice against a live ledger.

Then install the driver and set the variable:

```bash
npm i @neondatabase/serverless
```

### Verifying the driver

The driver is verified against a **real PostgreSQL server**, not a mock:

```bash
npm i -D pg
DATABASE_URL=postgres://user@127.0.0.1:5432/bolkhata_test \
  node tools/verify-postgres.mjs
```

It applies `schema.sql` to the database, then runs 50 assertions covering the
atomic transaction+audit write, idempotency under genuine concurrency, the
atomic reversal, rollback when the audit write fails, the constraints, and
shop isolation. It TRUNCATEs every table, so it refuses any database whose name
does not contain `test`.

**Status, stated plainly:** these 50 assertions passed against PostgreSQL
16.15. What has *not* been exercised is Neon specifically — its HTTP transport
and the `@neondatabase/serverless` adapter. The SQL and the schema are proven;
the last unproven link is that adapter.

---

## Environment variables

Set these in the Vercel dashboard, not in the repository. See `.env.example`.

| Variable | Needed for | Notes |
|---|---|---|
| `SYNC_SECRET` | all data endpoints | ≥32 characters. Without it every data endpoint returns 503. |
| `SYNC_SECRET_PREVIOUS` | staged rotation only | Accepted for verification, never for signing. Remove it once devices are re-enrolled. |
| `SYNC_TOKENS_VALID_FROM` | revocation | Epoch ms. Tokens issued before this are refused. |
| `DATABASE_URL` | durable storage | Absent → the memory driver, which the app refuses to sync against. |

Nothing here is prefixed `VITE_`, and nothing here may be. Vite compiles every
`VITE_`-prefixed variable into the browser bundle, where it is readable by
anyone who opens the page.

---

## Security

What the API does enforce:

- **Shop isolation.** The shop comes from the token; the body cannot name one.
- **Server-side financial validation.** Amounts are re-validated with the same
  shared module the browser uses, so a client that skips its own checks — or a
  crafted request that never touched the app — gets the identical refusal.
- **No SQL interpolation.** Every statement is parameterised; a customer named
  `'; DROP TABLE customers; --` is just a name. Asserted by a test that reads
  the driver's source.
- **No wildcard CORS.** The app is served from the same deployment, so
  same-origin is sufficient; a wildcard would let any page on the internet
  spend a leaked token.
- **`Cache-Control: no-store`** on every ledger response.
- **Internal errors are not returned.** An unexpected throw becomes a generic
  500; the detail goes to the server log.

What it does **not** do, stated so nobody assumes otherwise:

- **The PIN does not encrypt anything.** It gates the UI. The ledger is readable
  through the browser's developer tools whether or not a PIN is set, and the app
  says so on the Settings screen.
- **There are no user accounts.** A device token is a bearer credential. Anyone
  holding it can act as that shop.
- **Nothing revokes a single token instantly** short of
  `SYNC_TOKENS_VALID_FROM`, which revokes every token issued before an instant
  rather than one device's.
- **Shop isolation is enforced twice**, which is deliberate: the service layer
  takes the shop from the token, and the database carries a composite foreign
  key on `(shop_id, customer_id)` so a transaction whose shop disagrees with its
  customer's is unstorable. A future endpoint that forgets the check fails at
  the database rather than quietly mixing two shops' money.

---

## Local use

Vercel's dev server runs the functions alongside Vite:

```bash
npm i -g vercel          # optional, free
SYNC_SECRET=$(node tools/mint-token.mjs --new-secret | grep -o '[A-Za-z0-9_-]\{40,\}') vercel dev
```

Without that, `npm run dev` serves the app only; `/api/*` returns 404 and the
app behaves exactly as it does for the overwhelming majority of users, who will
never configure a server.

To exercise the API without any server at all:

```bash
npm run test:api
```

That drives the real handlers through a fake request/response pair — the same
auth, the same validation, the same service layer.
