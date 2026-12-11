-- A customer who has paid can tell the shop something went wrong. One per order.
-- It moves no money: the shop decides whether to refund.
ALTER TABLE orders ADD COLUMN problem text;
ALTER TABLE orders ADD COLUMN problem_at timestamptz;
ALTER TABLE orders ADD COLUMN problem_closed_at timestamptz;
