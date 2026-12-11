-- Paper type and print quality, CNIC and photo-sheet prices.

-- A price per page for each paper type.
ALTER TABLE rate_cards ADD COLUMN media text NOT NULL DEFAULT 'plain' CHECK (media IN ('plain','photo'));
ALTER TABLE rate_cards DROP CONSTRAINT rate_cards_branch_id_paper_colour_duplex_key;
ALTER TABLE rate_cards ADD CONSTRAINT rate_cards_choice UNIQUE (branch_id, paper, colour, duplex, media);

-- {high: {plain, photo}, cnic: {bw, bwBulk, colour, colourBulk}, photos: {plain: {"4": paisa}, photo: {...}}}
ALTER TABLE branches ADD COLUMN extra_prices jsonb NOT NULL DEFAULT '{}';
-- The printer already set up in Windows for a paper type and quality: {photo_normal, photo_high, plain_high} → printer id.
ALTER TABLE branches ADD COLUMN presets jsonb NOT NULL DEFAULT '{}';

-- A CNIC copy or a photo sheet made in the app has its own price.
ALTER TABLE documents ADD COLUMN product text CHECK (product IN ('cnic','photos'));
ALTER TABLE documents ADD COLUMN product_count int;
