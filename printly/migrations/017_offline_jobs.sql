-- Prints that were sent from a phone straight to the shop computer over the shop's Wi-Fi
-- (offline LAN printing). The computer reports them when the internet is back.
-- Only the record is kept: never the file, and not even its name.
CREATE TABLE offline_jobs (
  id          uuid PRIMARY KEY,
  branch_id   uuid NOT NULL REFERENCES branches(id),
  agent_id    uuid NOT NULL REFERENCES agents(id),
  device      text NOT NULL DEFAULT '',
  bytes       bigint NOT NULL DEFAULT 0,
  copies      int NOT NULL DEFAULT 1,
  colour      boolean NOT NULL DEFAULT true,
  duplex      text NOT NULL DEFAULT 'none',
  pay         text NOT NULL DEFAULT 'cash',
  state       text NOT NULL,
  cash_paisa  bigint NOT NULL DEFAULT 0,
  happened_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX offline_jobs_branch ON offline_jobs(branch_id, happened_at DESC);
