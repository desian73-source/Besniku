CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- USERS
CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name     TEXT NOT NULL,
  email         TEXT UNIQUE,
  phone         TEXT UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'employee' CHECK (role IN ('admin','employee')),
  is_active     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- DESTINATIONS
CREATE TABLE IF NOT EXISTS destinations (
  id    SERIAL PRIMARY KEY,
  name  TEXT UNIQUE NOT NULL
);

INSERT INTO destinations(name) VALUES ('Tiranë'),('Durrës'),('Vlorë')
ON CONFLICT (name) DO NOTHING;

-- INVOICES
CREATE TABLE IF NOT EXISTS invoices (
  id               BIGSERIAL PRIMARY KEY,
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  customer_name    TEXT NOT NULL,
  receiver_phone   TEXT NOT NULL,
  sender_phone     TEXT NOT NULL,
  item_details     TEXT NOT NULL,
  destination_id   INT REFERENCES destinations(id),
  destination_text TEXT,
  weight_kg        NUMERIC(10,2) NOT NULL,
  rate_lek         NUMERIC(10,2) NOT NULL DEFAULT 2.50,
  amount_lek       NUMERIC(12,2) GENERATED ALWAYS AS (weight_kg * rate_lek) STORED,
  is_paid          BOOLEAN NOT NULL DEFAULT false,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_invoices_user ON invoices(user_id);
CREATE INDEX IF NOT EXISTS idx_invoices_paid ON invoices(is_paid);
