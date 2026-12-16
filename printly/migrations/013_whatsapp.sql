-- WhatsApp inbox: one WhatsApp Business number per shop (Meta's Cloud API, linked to the shop's
-- own WhatsApp Business app through Coexistence). The access token is stored encrypted and
-- never leaves the server.
CREATE TABLE wa_accounts (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  phone_number_id text NOT NULL UNIQUE,
  waba_id text NOT NULL DEFAULT '',
  display_phone text NOT NULL DEFAULT '',
  token_sealed text NOT NULL DEFAULT '',
  -- live: real credentials. fixture: sample conversations for trying the screen out.
  mode text NOT NULL DEFAULT 'live' CHECK (mode IN ('live', 'fixture')),
  status text NOT NULL DEFAULT 'connecting' CHECK (status IN ('connecting', 'connected', 'unavailable')),
  last_error text NOT NULL DEFAULT '',
  connected_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE wa_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  wa_id text NOT NULL,
  name text NOT NULL DEFAULT '',
  last_at timestamptz NOT NULL DEFAULT now(),
  last_preview text NOT NULL DEFAULT '',
  unread int NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, wa_id)
);
CREATE INDEX wa_conversations_recent ON wa_conversations (tenant_id, last_at DESC);

CREATE TABLE wa_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES wa_conversations(id) ON DELETE CASCADE,
  -- WhatsApp's own message id: a retried webhook cannot add the same message twice.
  wamid text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('in', 'out')),
  kind text NOT NULL DEFAULT 'text',
  body text NOT NULL DEFAULT '',
  media_id text NOT NULL DEFAULT '',
  mime text NOT NULL DEFAULT '',
  file_name text NOT NULL DEFAULT '',
  size int NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT '',
  error text NOT NULL DEFAULT '',
  at timestamptz NOT NULL DEFAULT now(),
  -- Set when staff sent this attachment to a printer, so it is not printed twice by accident.
  printed_at timestamptz,
  printed_by text NOT NULL DEFAULT '',
  UNIQUE (tenant_id, wamid)
);
CREATE INDEX wa_messages_thread ON wa_messages (conversation_id, at);
