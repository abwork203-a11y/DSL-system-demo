-- Admin can edit a rep's order request and send it back; the rep accepts or declines.
-- Safe to run more than once.
--
-- New statuses
--   awaiting_rep  the admin changed the order and is waiting for the rep to answer
--   declined      the rep turned the admin's changes down (decline_reason says why)
-- When the rep accepts, the request becomes 'approved' and the order is created.

ALTER TABLE requests DROP CONSTRAINT IF EXISTS requests_status_check;
ALTER TABLE requests ADD CONSTRAINT requests_status_check
  CHECK (status IN ('pending', 'awaiting_rep', 'approved', 'rejected', 'cancelled', 'declined'));

ALTER TABLE requests ADD COLUMN IF NOT EXISTS original_payload JSONB;   -- what the rep first submitted
ALTER TABLE requests ADD COLUMN IF NOT EXISTS revised_by INTEGER REFERENCES users(id);
ALTER TABLE requests ADD COLUMN IF NOT EXISTS revised_at TIMESTAMPTZ;
ALTER TABLE requests ADD COLUMN IF NOT EXISTS acknowledged_at TIMESTAMPTZ;
ALTER TABLE requests ADD COLUMN IF NOT EXISTS decline_reason TEXT;
ALTER TABLE requests ADD COLUMN IF NOT EXISTS declined_at TIMESTAMPTZ;

-- Check: should list the three statuses' constraint and the six new columns
select conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid = 'requests'::regclass and conname = 'requests_status_check';

select column_name
from information_schema.columns
where table_name = 'requests'
  and column_name in ('original_payload', 'revised_by', 'revised_at', 'acknowledged_at', 'decline_reason', 'declined_at');
