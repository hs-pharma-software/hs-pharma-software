-- Premium campaigns: customers invite friends, shops bring customers; each level reached unlocks what Super Admin chose.
ALTER TABLE tenants ADD COLUMN shop_code text UNIQUE;
ALTER TABLE tenants ADD COLUMN premium_at timestamptz;
ALTER TABLE customers ADD COLUMN referred_shop uuid REFERENCES tenants(id);
CREATE TABLE campaigns (
  id               uuid PRIMARY KEY,
  name             text NOT NULL,
  active           boolean NOT NULL DEFAULT true,
  -- Levels: [{"at": 10, "unlock": ["no_logo","gold"]}, {"at": 20, "unlock": ["merge","split"]}], lowest first.
  customer_levels  jsonb NOT NULL DEFAULT '[]',
  shop_levels      jsonb NOT NULL DEFAULT '[]',
  -- When a friend counts: 'signup' now; 'first_print' (after their first paid print) when Super Admin switches it.
  count_when       text NOT NULL DEFAULT 'signup' CHECK (count_when IN ('signup','first_print')),
  starts_at        timestamptz NOT NULL DEFAULT now(),
  ends_at          timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);
