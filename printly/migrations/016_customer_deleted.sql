-- A customer who deletes their account keeps no personal details. The row stays (anonymised) so orders and wallet records still add up for the shops.
ALTER TABLE customers ADD COLUMN deleted_at timestamptz;
