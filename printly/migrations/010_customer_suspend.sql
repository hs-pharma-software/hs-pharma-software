-- A suspended customer can't sign in or order until Super Admin reactivates the account.
ALTER TABLE customers ADD COLUMN suspended_at timestamptz;
ALTER TABLE customers ADD COLUMN suspended_note text;
