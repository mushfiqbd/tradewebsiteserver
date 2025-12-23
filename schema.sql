-- BCRD Matching Engine - SQL Schema (PostgreSQL)

CREATE TABLE IF NOT EXISTS accounts (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- API keys for HMAC auth
CREATE TABLE IF NOT EXISTS api_keys (
  id SERIAL PRIMARY KEY,
  account_id INT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  api_key TEXT NOT NULL UNIQUE,
  api_secret TEXT NOT NULL,
  label TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Balances per asset
CREATE TABLE IF NOT EXISTS balances (
  id SERIAL PRIMARY KEY,
  account_id INT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  asset TEXT NOT NULL,
  available NUMERIC(32, 12) NOT NULL DEFAULT 0,
  locked NUMERIC(32, 12) NOT NULL DEFAULT 0,
  UNIQUE (account_id, asset)
);

-- Orders
CREATE TABLE IF NOT EXISTS orders (
  id BIGSERIAL PRIMARY KEY,
  account_id INT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  client_order_id TEXT,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
  type TEXT NOT NULL CHECK (type IN ('LIMIT', 'MARKET')),
  price NUMERIC(32, 12),
  quantity NUMERIC(32, 12) NOT NULL,
  filled_quantity NUMERIC(32, 12) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','PARTIALLY_FILLED','FILLED','CANCELED','REJECTED')),
  time_in_force TEXT,
  maker_fee NUMERIC(18, 10),
  taker_fee NUMERIC(18, 10),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_orders_symbol_status ON orders(symbol, status);

-- Trades (executions)
CREATE TABLE IF NOT EXISTS trades (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  account_id INT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  price NUMERIC(32, 12) NOT NULL,
  quantity NUMERIC(32, 12) NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('BUY','SELL')),
  fee_asset TEXT NOT NULL DEFAULT 'BNB',
  fee_amount NUMERIC(32, 12) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_trades_symbol_time ON trades(symbol, created_at DESC);

-- Ledger for balance changes (auditing)
CREATE TABLE IF NOT EXISTS ledger_entries (
  id BIGSERIAL PRIMARY KEY,
  account_id INT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  asset TEXT NOT NULL,
  delta NUMERIC(32, 12) NOT NULL,
  ref_type TEXT NOT NULL, -- e.g. ORDER_LOCK, ORDER_RELEASE, FEE, PNL
  ref_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ledger_account_time ON ledger_entries(account_id, created_at DESC);

