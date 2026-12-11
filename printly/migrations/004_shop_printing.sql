-- Which printer does which work, and whether a payment prints by itself.
ALTER TABLE branches ADD COLUMN bw_printer_id uuid REFERENCES printers(id) ON DELETE SET NULL;
ALTER TABLE branches ADD COLUMN colour_printer_id uuid REFERENCES printers(id) ON DELETE SET NULL;
-- Applies to payments nobody at the counter confirms (wallet, online gateway).
ALTER TABLE branches ADD COLUMN auto_print boolean NOT NULL DEFAULT true;

-- The shop's own payment QR codes, shown to its customers. Small images, base64.
CREATE TABLE shop_qr (
  branch_id  uuid NOT NULL REFERENCES branches(id),
  kind       text NOT NULL CHECK (kind IN ('jazzcash','easypaisa','bank')),
  mime       text NOT NULL CHECK (mime IN ('image/png','image/jpeg')),
  image      text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (branch_id, kind)
);
