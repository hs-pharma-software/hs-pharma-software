-- Scan and PDF tools Super Admin has switched off for a shop. Empty means the shop has them all,
-- so a tool added later is on without anyone doing anything.
ALTER TABLE tenants ADD COLUMN tools_off text[] NOT NULL DEFAULT '{}';
