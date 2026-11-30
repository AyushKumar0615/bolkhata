# Bolkhata · बोलखाता

**A voice-first udhaar (credit) ledger for small shopkeepers in India.**

The owner speaks, in whatever mix of Hindi, Kannada, Tamil and English they
actually speak. Bolkhata writes the entry, reads it back aloud for
confirmation, and keeps the khata.

> "Ramesh ji ke naam 250 rupaye udhaar likh do"
> → ₹250 credit for Ramesh ji, read back aloud, written only after a yes

---

## The problem

Millions of kirana stores, tailors, chai stalls and neighbourhood pharmacies
sell on credit every day and track it in a paper notebook or from memory. Dues
get forgotten, amounts get disputed, and chasing payment feels awkward.

Ledger apps already exist. Shopkeepers go back to the notebook anyway, because
an app entry means: open app → find customer → type an amount → save. That is
roughly 40 seconds with both hands, while a queue waits at the counter and
Indic script typing slows everything further.

**A spoken entry takes about ten seconds, one-handed**, and uses a habit the
owner already has — they already say "likh do" to a helper.

## Run it

### Docker, one command

```bash
docker compose up --build
```

Open **http://localhost:8080**. `localhost` is a secure context, so the
microphone works without HTTPS.

### Local development

```bash
npm install
npm run dev          # http://localhost:5173
```

### Tests

```bash
npm run test:all     # 482 assertions across six suites
```

| Suite | What it covers |
|---|---|
| `test:ledger` | 83 — money precision, idempotency, reversals, shop isolation, ageing, audit log, backup round-trip, legacy migration, PIN |
| `test:unit` | 53 — the voice parser across Hindi, Kannada and Tamil |
| `test:api` | 149 — the real API handlers: auth, shop isolation, validation, concurrent writes, reversal, analytics, the Postgres driver's SQL |
| `test:sync` | 109 — the v1→v2 schema upgrade over a real ledger, the outbox, backoff, and every merge-conflict branch |
| `test:ui` | 56 — real bundle in jsdom against a real IndexedDB, driving the full speak → confirm → save → reverse flow |
| `test:responsive` | 32 — breakpoints, horizontal overflow, and every tap target measured through the cascade |

Run one suite on its own with `npm run test:api`, `npm run test:sync`, and so on.

A further **50 assertions run against a real PostgreSQL server** rather than a
mock. They need a scratch database and the `pg` driver:

```bash
npm i -D pg
DATABASE_URL=postgres://user@127.0.0.1:5432/bolkhata_test node tools/verify-postgres.mjs
```

## Design

The interface is documented in **[DESIGN.md](DESIGN.md)** — colour roles,
type scale, motion tokens, breakpoints, and the reasoning behind each.

Three things worth knowing up front:

- **Deep forest green is the brand; emerald means money in; terracotta means
  money owed.** Those three never swap roles anywhere in the product.
- **The voice waveform is driven by real microphone levels** via an
  `AnalyserNode`, not a looping animation. Flat bars mean the mic genuinely
  is not hearing you.
- **Surfaces are warm ivory, not white**, because this replaces a paper
  notebook and should feel closer to paper than to a spreadsheet.

## What it does

1. **One big mic button.** Press, speak, done.
2. **Understands code-mixed speech.** Hindi-English, Kannada-English, Tamil.
3. **Reads the entry back aloud** before writing anything.
4. **Confirms hands-free** — say "haan" or "nahi", or tap.
5. **Answers spoken questions** — "Ramesh ka kitna baaki hai?",
   "Aaj kitna collection hua?", "Aaj kitna baaki hai?"
6. **Dashboard** — greeting, outstanding balance, today's credit and
   collection, customer counts, 14-day performance chart, dues and recent
   activity. Every figure computed from stored transactions.
7. **Customer directory** with misspelling-tolerant search, filtering and
   four sort orders; profiles show lifetime credit, lifetime repayments,
   ageing and full reversal history.
8. **Analytics** with 7 / 30 / 90-day ranges bucketed by day, week or month:
   credit vs repayment, collection rate, debt ageing, top customers.
9. **Reminders** — three message tones, each customer's own language, and a
   history of every reminder opened.
10. **Settings** — shop profile, language, voice preferences, PIN lock, JSON
    backup, CSV export, restore, audit log, opt-in demo data.

---

## Architecture

**New in v4:** a modular server API and an offline sync architecture, both off
by default. `API.md` covers the endpoints, the storage drivers, the environment
variables and what the API does and does not secure. `ARCHITECTURE.md` records
the v3 → v4 changes, including the merge rules and the known limitations.

```
src/
  data/           storage and domain rules — knows nothing about React
    money.js        integer paise, validation, formatting
    db.js           IndexedDB wrapper with real multi-store transactions
    repository.js   THE STORAGE BOUNDARY — swap this for Postgres later
    ledger.js       in-memory projection; every displayed figure derives here
    lock.js         PBKDF2 PIN via WebCrypto
    backup.js       export / restore / CSV
    migrate.js      v1 localStorage → IndexedDB
    demoData.js     opt-in sample records, never auto-loaded
  sync/           off unless a server is configured
    outbox.js       durable queue, written in the SAME txn as the ledger row
    client.js       HTTP, and which failures are worth retrying
    engine.js       push, pull, and the merge that refuses to lose money
shared/           imported by BOTH the browser and the server
  money.js        integer paise — one implementation, two runtimes
  txn-rules.js    what a valid entry is
  ids.js          id generation and the customer name key
  projections.js  every derived figure the app shows
api/              Vercel functions; closed until SYNC_SECRET is set
  _lib/           http, auth, service, storage port, two drivers, schema.sql
  lib/            voice and presentation
    parser.js       intent, clause splitting, direction, name extraction
    numbers.js      digits + number words, "dhai sau" → 250
    fuzzy.js        transliteration-tolerant customer matching
    speech.js       Web Speech API wrapper, yes/no detection
    i18n.js         UI labels and the spoken read-back sentences
  screens/        Dashboard, Voice, Customers, Activity, Reminders, Settings
  components/     sheets, navigation, lock screen, onboarding, shared UI
  hooks/
    useLedger.js    one ledger instance, via useSyncExternalStore
    useAudioLevel.js real mic levels for the waveform
```

### Why local-first

The ledger lives in IndexedDB on the device. A server sync belongs *on top of*
this, never in front of it:

- **Shop connectivity drops constantly.** A khata that stops working when the
  network does is worse than the notebook.
- **No waiting.** The owner cannot watch a spinner with a customer at the
  counter.
- **Zero running cost.** No database bill, no hosting bill, no API keys.

`repository.js` is the seam. It exposes a small set of domain methods
(`createCustomer`, `recordTransaction`, `reverseTransaction`, …) and nothing
above it mentions IndexedDB. Adding Postgres later means writing an
`HttpRepository` with the same methods — the screens, the ledger projection
and the voice engine do not change.

### Financial correctness

This is the part worth reading closely.

**Amounts are integer paise.** Never floats. `0.1 + 0.2 !== 0.3`, and a
shopkeeper who finds a balance a paisa out has no reason to trust the next
number. `money.js` validates and rejects zero, negatives, sub-paise precision
and implausibly large amounts, at the data layer rather than in the UI.

**Every write is idempotent.** Each intended entry gets an `idempotencyKey`
when the draft is created, reused on every save attempt. A unique index
enforces it in the database — checking-then-inserting would race against a
second tap. A double tap, or a voice "haan" arriving alongside a button press,
writes once. There is a test that fires two concurrent writes and asserts one
row.

**Nothing is ever deleted or edited.** Undo appends an equal and opposite
reversal; the original keeps a `reversedBy` pointer and stays visible, struck
through, in the customer's history. A reversal cannot itself be reversed.

**Every mutation writes an audit row in the same database transaction**, so a
transaction and its audit entry either both land or neither does. A rejected
write leaves no trace at all — also tested.

**Transactions cannot cross shops.** Every row carries a `shopId`, and
`recordTransaction` refuses a customer belonging to another shop.

**Persist first, then update memory.** If the write fails, memory is untouched
and the owner sees the error — rather than a balance that was never saved.
This was a real bug in v1, where a failed `localStorage` write only logged a
warning while the screen showed the new total.

**Near-duplicate warning.** An identical amount for the same customer within
two minutes raises a flag the owner can dismiss. It cannot be a hard rule — a
shop really does sell two ₹50 items to the same person — but an accidental
second confirm looks exactly the same, and only the owner can tell them apart.

### How the voice understanding works

`src/lib/parser.js` is a rule engine, not a model call: it works offline, runs
in under a millisecond, and is debuggable when it mishears. An LLM round trip
is 1–2 seconds on a 3G phone, and at a counter that gap is the product.

```
transcript
  → normalise      Devanagari/Kannada/Tamil digits → ASCII, strip ₹ and /-
  → de-imperative  "likh do" → "likh"       ← "do" is also the word for 2
  → split clauses  on "," / "aur" / "and" / "mattu" / "marrum"
  → per clause:
      amount       digits first, else number words ("dhai sau" → 250)
      direction    payment keywords checked BEFORE credit keywords
      name         whatever survives removing keywords, numbers and grammar
      match        fuzzy match against existing customers
  → confidence + "needs" flags → confirmation UI
```

Three details worth calling out:

**The `do` trap.** "paanch sau likh do" must be ₹500, not ₹502 — `do` is both
an imperative particle and the number two. Imperatives are stripped before
number parsing. There is a test pinning it.

**Payment beats credit.** "Sunita ne udhaar ke 500 de diye" is a *repayment*
that still contains the word "udhaar". Payment keywords match first.

**Names are never guessed silently.** `fuzzy.js` normalises transliteration
variants (Suneeta → Sunita, Rameysh → Ramesh) and honorifics (ji, bhai, akka,
anna). If two customers score within 0.08 of each other, that is treated as
*ambiguity, not a match*, and the owner is asked. Hands-free confirmation is
disabled whenever anything is flagged — if a name is uncertain, the owner
should look at the screen.

## Browser support

Voice input uses the Web Speech API: **Chrome, Edge and Safari**. Firefox has
no `SpeechRecognition`; the app detects this, says so plainly, and falls back
to typed entry rather than appearing broken.

The mic needs HTTPS or localhost. For a deployed demo, any static host with
HTTPS works — `npm run build` outputs a static `dist/`.

## Honest limits

- **ASR accuracy on code-mixed speech in a noisy market is the main risk.** The
  read-back, the explicit confirm step and ambiguity flagging exist to contain
  it, but accuracy will be lower for rarer dialects and unusual names.
- **The PIN locks the app; it does not encrypt the data.** Anyone with
  developer tools on an unlocked device can still read IndexedDB. The app says
  this in Settings rather than implying more.
- **One device by default, and sync is off until you set up a server.** The
  khata lives in this browser. v4 adds the machinery for a server — an API, a
  durable outbox, idempotent replay, conflict detection — but it stays inert
  unless you deploy one, apply a schema and enrol the device. Until then the
  app says plainly that the khata is on this phone only.
- **Sync is not a backup, even when it is on.** The JSON export is: it is a file
  in your own hands. The Sync screen says this too. Hence the backup export —
  lose the phone without one and the khata is gone.
- **Neon's adapter is the one unproven link.** The Postgres driver, its SQL and
  the schema are verified against a real PostgreSQL 16.15 server by
  `tools/verify-postgres.mjs` (50 assertions). What has not been exercised is
  `@neondatabase/serverless` and its HTTP transport. See API.md.
- **"Sent" is never claimed.** Bolkhata opens a `wa.me` deep link, which
  hands WhatsApp a pre-filled message. It does not send it and gets no
  delivery receipt, so the history records "WhatsApp khola gaya" — opened —
  and never "sent".
- **Voice-note reminders are partly manual.** The app records the note and
  lets the owner save it; attaching it to WhatsApp is still manual, because
  `wa.me` links cannot carry an audio attachment. The text reminder is fully
  automated.
- **Number words cover what shopkeepers actually say**, not an exhaustive
  1–100 table — odd amounts get spoken as digits anyway.

## Upgrading from v1

A v1 `localStorage` khata is imported automatically on first run: rupees are
converted to paise, invalid rows are skipped, the import is recorded in the
audit log, and the original key is left untouched as a fallback. Re-running the
migration adds nothing.

## Licence

MIT
