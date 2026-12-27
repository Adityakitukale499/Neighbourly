-- Neighbourly schema. Applied once, automatically, by the API on first boot (see src/db.ts).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE user_role AS ENUM ('CUSTOMER', 'SHOPKEEPER');
CREATE TYPE order_status AS ENUM ('PENDING', 'ACCEPTED', 'PARTIALLY_ACCEPTED', 'DECLINED', 'CANCELLED');

CREATE TABLE societies (
  id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash TEXT NOT NULL,
  role          user_role NOT NULL,
  society_id    UUID REFERENCES societies(id),
  -- The customer's saved delivery details: NULL until their first checkout, then kept up to date by each checkout.
  flat_number   TEXT CHECK (char_length(flat_number) BETWEEN 1 AND 20),
  block         TEXT CHECK (char_length(block) BETWEEN 1 AND 40),
  phone         TEXT CHECK (phone ~ '^[0-9]{10}$'),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- A customer always lives in a society; a shopkeeper is linked to a shop instead.
  CONSTRAINT customer_has_society CHECK ((role = 'CUSTOMER') = (society_id IS NOT NULL)),
  CONSTRAINT only_customers_have_delivery_details CHECK (
    role = 'CUSTOMER' OR (flat_number IS NULL AND block IS NULL AND phone IS NULL)
  ),
  -- Flat and phone are saved together or not at all; a block alone means nothing.
  CONSTRAINT delivery_details_complete CHECK (
    (flat_number IS NULL) = (phone IS NULL) AND (block IS NULL OR flat_number IS NOT NULL)
  )
);

CREATE TABLE shops (
  id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name     TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL
);

-- Which societies a shop delivers to.
CREATE TABLE shop_societies (
  shop_id    UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  society_id UUID NOT NULL REFERENCES societies(id) ON DELETE CASCADE,
  PRIMARY KEY (shop_id, society_id)
);

-- One shopkeeper runs exactly one shop, and a shop has exactly one shopkeeper.
CREATE TABLE shopkeepers (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  shop_id UUID NOT NULL UNIQUE REFERENCES shops(id) ON DELETE CASCADE
);

CREATE TABLE products (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id        UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  name           TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  unit           TEXT NOT NULL CHECK (char_length(unit) BETWEEN 1 AND 30),
  price_paise    INTEGER NOT NULL CHECK (price_paise BETWEEN 100 AND 10000000),
  emoji          TEXT NOT NULL CHECK (char_length(emoji) BETWEEN 1 AND 8),
  -- Units on the shelf right now. Only an accepted order takes from it, so it can never go below zero.
  stock_quantity INTEGER NOT NULL DEFAULT 0 CHECK (stock_quantity BETWEEN 0 AND 9999),
  -- Hidden products stay in the table (orders refer to them) but are not shown to customers.
  active         BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- A shop cannot have "Milk" and "milk".
CREATE UNIQUE INDEX products_shop_name_idx ON products (shop_id, lower(name));

CREATE TABLE orders (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number      BIGINT GENERATED ALWAYS AS IDENTITY (START WITH 1001) UNIQUE,
  customer_id       UUID NOT NULL REFERENCES users(id),
  society_id        UUID NOT NULL REFERENCES societies(id),
  shop_id           UUID NOT NULL REFERENCES shops(id),
  idempotency_key   UUID NOT NULL,
  status            order_status NOT NULL DEFAULT 'PENDING',
  total_paise       INTEGER NOT NULL CHECK (total_paise > 0),
  final_total_paise INTEGER,
  -- Where to deliver, copied at checkout; later changes to the customer's profile never alter it.
  delivery_flat_number TEXT NOT NULL CHECK (char_length(delivery_flat_number) BETWEEN 1 AND 20),
  delivery_block       TEXT CHECK (char_length(delivery_block) BETWEEN 1 AND 40),
  delivery_phone       TEXT NOT NULL CHECK (delivery_phone ~ '^[0-9]{10}$'),
  delivery_note        TEXT CHECK (char_length(delivery_note) BETWEEN 1 AND 200),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- One checkout (idempotency key) creates at most one order per shop.
  CONSTRAINT one_order_per_checkout_and_shop UNIQUE (customer_id, idempotency_key, shop_id),

  -- The payable total exists exactly when the shopkeeper has decided, and always agrees with the status.
  CONSTRAINT final_total_matches_status CHECK (
    CASE status
      WHEN 'PENDING'            THEN final_total_paise IS NULL
      WHEN 'CANCELLED'          THEN final_total_paise IS NULL
      WHEN 'ACCEPTED'           THEN final_total_paise IS NOT DISTINCT FROM total_paise
      WHEN 'DECLINED'           THEN final_total_paise IS NOT DISTINCT FROM 0
      WHEN 'PARTIALLY_ACCEPTED' THEN final_total_paise IS NOT NULL
                                 AND final_total_paise > 0
                                 AND final_total_paise < total_paise
    END
  )
);
CREATE INDEX orders_shop_queue_idx ON orders (shop_id, created_at DESC);
CREATE INDEX orders_customer_history_idx ON orders (customer_id, created_at DESC);

CREATE TABLE order_items (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id          UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id        UUID NOT NULL REFERENCES products(id),
  quantity          INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  -- NULL until the shopkeeper decides (and forever, if the customer cancels first).
  accepted_quantity INTEGER CHECK (accepted_quantity BETWEEN 0 AND quantity),
  -- What the customer saw at checkout. Later edits to the product never rewrite an existing order.
  product_name      TEXT NOT NULL,
  unit              TEXT NOT NULL,
  emoji             TEXT NOT NULL,
  unit_price_paise  INTEGER NOT NULL CHECK (unit_price_paise > 0),
  UNIQUE (order_id, product_id)
);

-- Append-only audit trail: who moved an order into which status, and when.
CREATE TABLE order_status_history (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id   UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status     order_status NOT NULL,
  actor_id   UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX order_status_history_order_idx ON order_status_history (order_id);
