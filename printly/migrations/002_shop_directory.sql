-- Shops appear in the app's "Find shops" list unless the owner switches it off.
ALTER TABLE branches ADD COLUMN listed boolean NOT NULL DEFAULT true;
