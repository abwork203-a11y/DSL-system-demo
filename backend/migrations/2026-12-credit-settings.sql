-- Credit settings: a default credit limit and default credit days for all distributors,
-- with an optional custom value per distributor. Safe to run more than once.
--
-- distributors.credit_limit  already exists. NULL now means "use the default".
-- distributors.credit_days   NULL means "use the default".
-- orders.due_date            for credit orders: the day payment is due, fixed when the order is created.

CREATE TABLE IF NOT EXISTS credit_settings (
  id                   INTEGER PRIMARY KEY CHECK (id = 1),     -- always exactly one row
  default_credit_limit NUMERIC(14,2) CHECK (default_credit_limit >= 0),   -- NULL = no limit
  default_credit_days  INTEGER CHECK (default_credit_days >= 1),          -- NULL = no due date
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by           INTEGER REFERENCES users(id) ON DELETE SET NULL
);

INSERT INTO credit_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Same access pattern as the other tables the app reads without a zone rule
ALTER TABLE credit_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS app_runtime_all ON credit_settings;
CREATE POLICY app_runtime_all ON credit_settings FOR ALL TO app_runtime USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON credit_settings TO app_runtime;

ALTER TABLE distributors ADD COLUMN IF NOT EXISTS credit_days INTEGER CHECK (credit_days >= 1);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS due_date DATE;

-- Check: one settings row, both new columns present
select * from credit_settings;

select table_name, column_name
from information_schema.columns
where (table_name = 'distributors' and column_name = 'credit_days')
   or (table_name = 'orders' and column_name = 'due_date');
