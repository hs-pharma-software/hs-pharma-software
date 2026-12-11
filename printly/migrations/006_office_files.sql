-- Excel and PowerPoint, as well as Word.
ALTER TABLE documents DROP CONSTRAINT documents_kind_check;
ALTER TABLE documents ADD CONSTRAINT documents_kind_check CHECK (kind IN ('pdf','jpg','png','docx','xlsx','pptx'));
-- The customer didn't like the preview: the shop downloads the original and prints it by hand.
ALTER TABLE documents ADD COLUMN shop_prints boolean NOT NULL DEFAULT false;
ALTER TABLE print_jobs ADD COLUMN by_hand boolean NOT NULL DEFAULT false;
