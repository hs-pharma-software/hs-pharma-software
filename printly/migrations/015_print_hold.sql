-- A printed file is kept private for one hour so Super Admin can bring it back for the shop; the customer can ask for it to go at once.
ALTER TABLE documents ADD COLUMN hold_until timestamptz;
ALTER TABLE documents ADD COLUMN delete_after_print boolean NOT NULL DEFAULT false;
CREATE INDEX documents_hold ON documents(hold_until) WHERE hold_until IS NOT NULL AND deleted_at IS NULL;
