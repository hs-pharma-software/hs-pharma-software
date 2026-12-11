-- Customer accounts and the PrintLey wallet. A balance is never stored: it is
-- the sum of the entries, and each entry can be written only once.
CREATE TABLE customers (
  id            uuid PRIMARY KEY,
  public_id     text NOT NULL UNIQUE,     -- the user id shown in the app, and the invite code
  phone         text NOT NULL UNIQUE,     -- 03XXXXXXXXX; not verified until an SMS provider exists
  name          text NOT NULL,
  password_hash text NOT NULL,
  referred_by   uuid REFERENCES customers(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE customer_sessions (
  token_hash  text PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES customers(id),
  expires_at  timestamptz NOT NULL
);

CREATE TABLE wallet_entries (
  id           uuid PRIMARY KEY,
  customer_id  uuid NOT NULL REFERENCES customers(id),
  kind         text NOT NULL CHECK (kind IN ('topup','invite','follow','print','refund')),
  amount_paisa bigint NOT NULL,           -- negative when spent
  ref          text NOT NULL,             -- top-up id, order id, invited customer or social page
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, kind, ref)
);
CREATE INDEX wallet_entries_customer ON wallet_entries(customer_id, created_at DESC);

-- Money sent to the platform's own account; added only after a person checks it.
CREATE TABLE topups (
  id           uuid PRIMARY KEY,
  customer_id  uuid NOT NULL REFERENCES customers(id),
  method       text NOT NULL CHECK (method IN ('jazzcash','easypaisa','bank')),
  amount_paisa bigint NOT NULL CHECK (amount_paisa > 0),
  reference    text NOT NULL,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  decided_by   uuid REFERENCES users(id),
  decided_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
-- One bank transaction can't be claimed twice.
CREATE UNIQUE INDEX topups_reference ON topups(method, lower(reference)) WHERE status <> 'rejected';

ALTER TABLE orders ADD COLUMN customer_id uuid REFERENCES customers(id);
ALTER TABLE orders DROP CONSTRAINT orders_pay_method_check;
ALTER TABLE orders ADD CONSTRAINT orders_pay_method_check CHECK (pay_method IN ('cash','transfer','online','wallet'));
ALTER TABLE payments DROP CONSTRAINT payments_method_check;
ALTER TABLE payments ADD CONSTRAINT payments_method_check CHECK (method IN ('cash','transfer','online','wallet'));

-- Wallet prints are paid to the platform, which then owes the shop.
CREATE TABLE shop_settlements (
  id           uuid PRIMARY KEY,
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  amount_paisa bigint NOT NULL CHECK (amount_paisa > 0),
  reference    text NOT NULL,
  created_by   uuid NOT NULL REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);
