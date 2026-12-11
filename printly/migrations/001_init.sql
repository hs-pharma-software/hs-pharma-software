-- Printly by Mavin, first schema. Money is integer paisa. No file bytes here.

CREATE TABLE plans (
  id            text PRIMARY KEY,
  name          text NOT NULL,
  monthly_paisa bigint NOT NULL CHECK (monthly_paisa >= 0),
  yearly_paisa  bigint NOT NULL CHECK (yearly_paisa >= 0),
  max_printers  int NOT NULL,            -- -1 = no limit
  max_branches  int NOT NULL,
  max_staff     int NOT NULL,
  features      jsonb NOT NULL DEFAULT '[]',
  sort          int NOT NULL DEFAULT 0,
  active        boolean NOT NULL DEFAULT true
);

CREATE TABLE tenants (
  id             uuid PRIMARY KEY,
  name           text NOT NULL,
  -- Four separate gates; the kiosk opens only when all that apply pass.
  approval       text NOT NULL DEFAULT 'pending'  CHECK (approval IN ('pending','approved','rejected','suspended')),
  approval_note  text,
  plan_id        text NOT NULL REFERENCES plans(id),
  billing_cycle  text NOT NULL DEFAULT 'monthly'  CHECK (billing_cycle IN ('monthly','yearly')),
  referral_code  text,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE branches (
  id             uuid PRIMARY KEY,
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  slug           text NOT NULL UNIQUE,   -- the permanent QR address
  name           text NOT NULL,
  city           text NOT NULL,
  province       text NOT NULL DEFAULT '',
  address        text NOT NULL DEFAULT '',
  phone          text NOT NULL DEFAULT '',
  opening_hours  jsonb,                  -- null = always open
  paused         boolean NOT NULL DEFAULT false,
  accept_cash    boolean NOT NULL DEFAULT true,
  transfer_details text NOT NULL DEFAULT '',  -- shown for manual transfer; empty = not offered
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX branches_tenant ON branches(tenant_id);

CREATE TABLE users (
  id             uuid PRIMARY KEY,
  email          text NOT NULL UNIQUE,
  phone          text NOT NULL DEFAULT '',
  name           text NOT NULL,
  password_hash  text NOT NULL,
  platform_role  text CHECK (platform_role IN ('admin','operations','finance','support')),
  active         boolean NOT NULL DEFAULT true,
  email_verified_at timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
  user_id    uuid NOT NULL REFERENCES users(id),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  role       text NOT NULL CHECK (role IN ('owner','manager','counter')),
  branch_id  uuid REFERENCES branches(id),   -- null = every branch
  active     boolean NOT NULL DEFAULT true,
  PRIMARY KEY (user_id, tenant_id)
);
CREATE INDEX memberships_tenant ON memberships(tenant_id);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE subscriptions (
  id         uuid PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  plan_id    text NOT NULL REFERENCES plans(id),
  status     text NOT NULL CHECK (status IN ('pending_payment','active','grace','expired','cancelled')),
  starts_at  timestamptz,
  ends_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX subscriptions_tenant ON subscriptions(tenant_id, created_at DESC);

CREATE SEQUENCE subscription_invoice_no;
CREATE TABLE subscription_invoices (
  id              uuid PRIMARY KEY,
  number          text NOT NULL UNIQUE,
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  subscription_id uuid NOT NULL REFERENCES subscriptions(id),
  amount_paisa    bigint NOT NULL CHECK (amount_paisa >= 0),
  status          text NOT NULL DEFAULT 'due' CHECK (status IN ('due','paid','void')),
  reference       text,
  paid_at         timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE pairing_codes (
  code_hash  text PRIMARY KEY,
  branch_id  uuid NOT NULL REFERENCES branches(id),
  created_by uuid NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL,
  used_at    timestamptz
);

CREATE TABLE agents (
  id           uuid PRIMARY KEY,
  branch_id    uuid NOT NULL REFERENCES branches(id),
  name         text NOT NULL,
  token_hash   text NOT NULL UNIQUE,
  version      text NOT NULL DEFAULT '',
  last_seen_at timestamptz,
  revoked_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agents_branch ON agents(branch_id);

CREATE TABLE printers (
  id           uuid PRIMARY KEY,
  branch_id    uuid NOT NULL REFERENCES branches(id),
  agent_id     uuid NOT NULL REFERENCES agents(id),
  system_name  text NOT NULL,
  label        text NOT NULL,
  -- what the driver reports: {colour, duplex, paper:["A4",...]}
  capabilities jsonb NOT NULL DEFAULT '{}',
  health       text NOT NULL DEFAULT 'unknown' CHECK (health IN ('ready','offline','paper_out','jam','error','unknown')),
  enabled      boolean NOT NULL DEFAULT false,  -- the owner switches it on
  test_requested_at timestamptz,
  UNIQUE (agent_id, system_name)
);
CREATE INDEX printers_branch ON printers(branch_id);

CREATE TABLE rate_cards (
  id          uuid PRIMARY KEY,
  branch_id   uuid NOT NULL REFERENCES branches(id),
  paper       text NOT NULL,                -- A4, A3, Legal ...
  colour      boolean NOT NULL,
  duplex      boolean NOT NULL,
  per_page_paisa bigint NOT NULL CHECK (per_page_paisa > 0),
  UNIQUE (branch_id, paper, colour, duplex)
);

CREATE TABLE upload_sessions (
  id         uuid PRIMARY KEY,
  branch_id  uuid NOT NULL REFERENCES branches(id),
  token_hash text NOT NULL UNIQUE,
  ip_hash    text NOT NULL DEFAULT '',
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE documents (
  id           uuid PRIMARY KEY,
  session_id   uuid NOT NULL REFERENCES upload_sessions(id),
  branch_id    uuid NOT NULL REFERENCES branches(id),
  file_name    text NOT NULL,              -- shown back to the customer only
  kind         text NOT NULL CHECK (kind IN ('pdf','jpg','png','docx')),
  size_bytes   bigint NOT NULL,
  status       text NOT NULL CHECK (status IN ('converting','ready','failed','deleted')),
  error        text,
  pages        int,
  original_key text,
  print_key    text,                       -- the PDF that is priced and printed
  expires_at   timestamptz NOT NULL,
  deleted_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX documents_session ON documents(session_id);
CREATE INDEX documents_due ON documents(expires_at) WHERE deleted_at IS NULL;
CREATE INDEX documents_converting ON documents(created_at) WHERE status = 'converting';

CREATE TABLE orders (
  id              uuid PRIMARY KEY,
  branch_id       uuid NOT NULL REFERENCES branches(id),
  session_id      uuid NOT NULL UNIQUE REFERENCES upload_sessions(id),  -- one order per upload session
  tracking_hash   text NOT NULL UNIQUE,
  collection_code text NOT NULL,
  total_paisa     bigint NOT NULL CHECK (total_paisa > 0),
  pay_method      text NOT NULL CHECK (pay_method IN ('cash','transfer','online')),
  pay_state       text NOT NULL CHECK (pay_state IN
                    ('unpaid','awaiting_cash','verifying','paid','refund_required','refund_pending','refunded','expired','cancelled')),
  expires_at      timestamptz NOT NULL,
  paid_at         timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX orders_branch ON orders(branch_id, created_at DESC);
CREATE INDEX orders_unpaid ON orders(expires_at) WHERE pay_state IN ('unpaid','awaiting_cash','verifying');

CREATE TABLE print_jobs (
  id           uuid PRIMARY KEY,
  order_id     uuid NOT NULL REFERENCES orders(id),
  branch_id    uuid NOT NULL REFERENCES branches(id),
  document_id  uuid NOT NULL REFERENCES documents(id),
  seq          int NOT NULL,
  -- {paper, colour, duplex, binding, copies, pages:"1-3,5", orientation, scaling}
  options      jsonb NOT NULL,
  printed_pages int NOT NULL,
  sheets       int NOT NULL,
  price_paisa  bigint NOT NULL,
  state        text NOT NULL CHECK (state IN
                 ('held','queued','claimed','downloading','submitting','submitted','printing','completed','needs_attention','failed','cancelled','expired')),
  detail       text,
  agent_id     uuid REFERENCES agents(id),
  printer_id   uuid REFERENCES printers(id),
  lease_until  timestamptz,
  attempts     int NOT NULL DEFAULT 0,
  not_before   timestamptz NOT NULL DEFAULT now(),
  created_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  UNIQUE (order_id, seq)
);
CREATE INDEX print_jobs_queue ON print_jobs(branch_id, not_before) WHERE state = 'queued';
CREATE INDEX print_jobs_leased ON print_jobs(lease_until) WHERE state IN ('claimed','downloading','submitting','submitted','printing');
CREATE INDEX print_jobs_document ON print_jobs(document_id);

CREATE TABLE print_attempts (
  id         uuid PRIMARY KEY,
  job_id     uuid NOT NULL REFERENCES print_jobs(id),
  agent_id   uuid NOT NULL REFERENCES agents(id),
  printer_id uuid NOT NULL REFERENCES printers(id),
  number     int NOT NULL,
  outcome    text,
  detail     text,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at   timestamptz,
  UNIQUE (job_id, number)
);

CREATE TABLE payments (
  id           uuid PRIMARY KEY,
  order_id     uuid NOT NULL REFERENCES orders(id),
  method       text NOT NULL CHECK (method IN ('cash','transfer','online')),
  provider     text NOT NULL,                -- counter, manual, demo, jazzcash ...
  reference    text NOT NULL,
  amount_paisa bigint NOT NULL,
  status       text NOT NULL CHECK (status IN ('pending','succeeded','rejected','failed')),
  confirmed_by uuid REFERENCES users(id),
  confirmed_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, reference)
);
-- An order can be paid once.
CREATE UNIQUE INDEX payments_one_success ON payments(order_id) WHERE status = 'succeeded';
CREATE INDEX payments_order ON payments(order_id);

CREATE TABLE webhook_events (
  provider    text NOT NULL,
  event_id    text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  result      text NOT NULL DEFAULT '',
  PRIMARY KEY (provider, event_id)           -- a replay is a no-op
);

CREATE TABLE refunds (
  id           uuid PRIMARY KEY,
  order_id     uuid NOT NULL REFERENCES orders(id),
  amount_paisa bigint NOT NULL CHECK (amount_paisa > 0),
  reason       text NOT NULL,
  status       text NOT NULL CHECK (status IN ('required','pending','completed','failed')),
  provider_ref text,
  completed_by uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE UNIQUE INDEX refunds_one_open ON refunds(order_id) WHERE status <> 'failed';

-- Shop printing money and platform subscription money never share an account.
CREATE TABLE ledger_entries (
  id           uuid PRIMARY KEY,
  book         text NOT NULL CHECK (book IN ('shop_print','platform_subscription')),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  branch_id    uuid REFERENCES branches(id),
  kind         text NOT NULL,                 -- sale_cash, sale_transfer, sale_online, refund, subscription
  amount_paisa bigint NOT NULL,               -- negative for money going back
  source_id    uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, source_id)                    -- posting twice is impossible
);
CREATE INDEX ledger_tenant ON ledger_entries(tenant_id, book, created_at);

CREATE TABLE notifications (
  id         uuid PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  branch_id  uuid REFERENCES branches(id),
  kind       text NOT NULL,
  message    text NOT NULL,
  read_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_tenant ON notifications(tenant_id, created_at DESC);

CREATE TABLE support_tickets (
  id         uuid PRIMARY KEY,
  tenant_id  uuid REFERENCES tenants(id),
  subject    text NOT NULL,
  body       text NOT NULL,
  contact    text NOT NULL DEFAULT '',
  status     text NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','closed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE referrals (
  code       text PRIMARY KEY,
  rep_name   text NOT NULL,
  commission_percent numeric(5,2) NOT NULL DEFAULT 0,
  active     boolean NOT NULL DEFAULT true
);

CREATE TABLE audit_events (
  id         bigserial PRIMARY KEY,
  tenant_id  uuid,
  actor      text NOT NULL,                   -- user id, agent id or 'system'
  action     text NOT NULL,
  target     text NOT NULL DEFAULT '',
  detail     jsonb NOT NULL DEFAULT '{}',     -- never document contents
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_tenant ON audit_events(tenant_id, created_at DESC);

CREATE TABLE rate_limits (
  key        text PRIMARY KEY,
  count      int NOT NULL,
  reset_at   timestamptz NOT NULL
);

CREATE TABLE settings (
  key   text PRIMARY KEY,
  value jsonb NOT NULL
);

-- Placeholder plans; the Super Admin edits every figure.
INSERT INTO plans (id, name, monthly_paisa, yearly_paisa, max_printers, max_branches, max_staff, features, sort) VALUES
  ('starter',    'Starter',    60000,   600000,  1,  1,  1, '["kiosk","cash","transfer","reports"]', 1),
  ('growth',     'Growth',    120000,  1200000,  3,  1,  3, '["kiosk","cash","transfer","reports","duplex","large_paper"]', 2),
  ('business',   'Business',  200000,  2000000,  6,  3, -1, '["kiosk","cash","transfer","reports","duplex","large_paper","branches","roles","api","branding"]', 3),
  ('enterprise', 'Enterprise',     0,        0, -1, -1, -1, '["kiosk","cash","transfer","reports","duplex","large_paper","branches","roles","api","branding","sso"]', 4);
