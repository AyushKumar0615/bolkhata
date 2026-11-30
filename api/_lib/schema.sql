-- Bolkhata 4.0 — server-side schema.
--
-- Apply this once against a fresh Postgres database before setting
-- DATABASE_URL. See API.md for the one command that does it.
--
-- Design notes that matter:
--   * amount_paise is BIGINT, never NUMERIC and never a float. Money here is a
--     count of paise, so integer arithmetic is exact by construction.
--   * every table carries shop_id and every query filters on it. That is the
--     isolation boundary; there is no row that belongs to no shop.
--   * the unique index on (shop_id, idempotency_key) is what actually prevents
--     a double write. A check-then-insert would race; this cannot.
--   * transactions are append-only. There is no DELETE anywhere in the app and
--     the only UPDATE sets reversed_by once. A correction is a new row.

CREATE TABLE IF NOT EXISTS shops (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  owner_name   TEXT NOT NULL DEFAULT '',
  lang         TEXT NOT NULL DEFAULT 'hi-IN',
  created_at   BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS customers (
  id          TEXT PRIMARY KEY,
  shop_id     TEXT NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  name        TEXT NOT NULL,
  name_key    TEXT NOT NULL,
  phone       TEXT NOT NULL DEFAULT '',
  lang        TEXT NOT NULL DEFAULT 'hi-IN',
  note        TEXT NOT NULL DEFAULT '',
  archived    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  BIGINT NOT NULL
);

-- One customer per normalised name per shop, matching the browser's rule.
CREATE UNIQUE INDEX IF NOT EXISTS customers_shop_name_key ON customers (shop_id, name_key);
CREATE INDEX IF NOT EXISTS customers_shop ON customers (shop_id);

-- Lets transactions reference (shop_id, customer_id) as a pair. Without this
-- the database would happily store a transaction whose shop_id disagrees with
-- its customer's, and shop isolation would rest entirely on the service layer
-- remembering to check. See the composite foreign key below.
ALTER TABLE customers DROP CONSTRAINT IF EXISTS customers_shop_id_pair;
ALTER TABLE customers ADD CONSTRAINT customers_shop_id_pair UNIQUE (shop_id, id);

CREATE TABLE IF NOT EXISTS transactions (
  id               TEXT PRIMARY KEY,
  shop_id          TEXT NOT NULL REFERENCES shops(id) ON DELETE RESTRICT,
  customer_id      TEXT NOT NULL,
  type             TEXT NOT NULL CHECK (type IN ('credit', 'payment')),
  amount_paise     BIGINT NOT NULL CHECK (amount_paise > 0),
  idempotency_key  TEXT NOT NULL,
  source           TEXT NOT NULL DEFAULT 'api',
  transcript       TEXT NOT NULL DEFAULT '',
  note             TEXT NOT NULL DEFAULT '',
  reversal_of      TEXT REFERENCES transactions(id),
  reversed_by      TEXT REFERENCES transactions(id),
  at               BIGINT NOT NULL
);

-- Defence in depth for shop isolation. The service layer already takes the
-- shop from the verified token and never from the request body, but that is one
-- layer; this makes a transaction whose shop disagrees with its customer's shop
-- unstorable, so a future endpoint that forgets the check fails loudly at the
-- database instead of quietly mixing two shops' money.
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_customer_same_shop;
ALTER TABLE transactions ADD CONSTRAINT transactions_customer_same_shop
  FOREIGN KEY (shop_id, customer_id) REFERENCES customers (shop_id, id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX IF NOT EXISTS transactions_idempotency ON transactions (shop_id, idempotency_key);
CREATE INDEX IF NOT EXISTS transactions_shop_at ON transactions (shop_id, at);
CREATE INDEX IF NOT EXISTS transactions_customer_at ON transactions (customer_id, at);

-- Append-only. Nothing in the application deletes from here.
CREATE TABLE IF NOT EXISTS audit (
  id           TEXT PRIMARY KEY,
  shop_id      TEXT NOT NULL,
  action       TEXT NOT NULL,
  entity_type  TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  before_json  JSONB,
  after_json   JSONB,
  meta_json    JSONB,
  at           BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS audit_shop_at ON audit (shop_id, at DESC);

CREATE TABLE IF NOT EXISTS reminders (
  id           TEXT PRIMARY KEY,
  shop_id      TEXT NOT NULL,
  customer_id  TEXT NOT NULL,
  -- No 'sent': the app hands the message to WhatsApp and cannot observe
  -- delivery, so there is no column in which to record a claim about it.
  action       TEXT NOT NULL CHECK (action IN ('reminder.prepared', 'reminder.opened')),
  tone         TEXT NOT NULL DEFAULT 'gentle',
  message      TEXT NOT NULL DEFAULT '',
  at           BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS reminders_shop_at ON reminders (shop_id, at DESC);
