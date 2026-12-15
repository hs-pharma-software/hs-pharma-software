-- The font library: free-licence fonts downloaded once and kept here for every shop and
-- every future file. The files themselves are woff2, one row per weight, style and script.
CREATE TABLE fonts (
  id text PRIMARY KEY,
  family text NOT NULL,
  category text NOT NULL DEFAULT '',
  scripts text[] NOT NULL DEFAULT '{}',
  licence text NOT NULL DEFAULT '',
  -- Programs' own fonts this one can stand in for with the same letter widths (Carlito for Calibri).
  stands_for text[] NOT NULL DEFAULT '{}',
  added_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE font_files (
  id bigserial PRIMARY KEY,
  font_id text NOT NULL REFERENCES fonts(id) ON DELETE CASCADE,
  weight int NOT NULL,
  style text NOT NULL,
  subset text NOT NULL,
  bytes bytea NOT NULL,
  UNIQUE (font_id, weight, style, subset)
);

-- Which Mavin Office apps (docs, sheets, slides) Super Admin has switched on for a shop.
-- Empty means none: Mavin Office is off until it is switched on.
ALTER TABLE tenants ADD COLUMN office_apps text[] NOT NULL DEFAULT '{}';
