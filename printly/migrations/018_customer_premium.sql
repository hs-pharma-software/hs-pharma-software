-- Super Admin can mark a customer as premium. Their prints made in the app carry no PrintLey logo.
ALTER TABLE customers ADD COLUMN premium_at timestamptz;
