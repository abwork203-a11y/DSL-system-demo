-- Per-line discounts on order items. Safe to run more than once.
--
-- price_at_time_of_order keeps meaning "what the distributor pays per unit", so it
-- now holds the price AFTER the line discount. That way line_total, the ledger,
-- reports and invoices all use the discounted figure without any other change.
-- The three new columns record how that price was reached.
--   list_price_at_time_of_order  unit price before the line discount
--   line_discount_type           'fixed' (amount off per unit) or 'percentage'
--   line_discount_value          the amount or the percent
-- Older rows leave all three empty, meaning "no line discount".

ALTER TABLE order_items ADD COLUMN IF NOT EXISTS list_price_at_time_of_order NUMERIC(12,2) CHECK (list_price_at_time_of_order >= 0);
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS line_discount_type TEXT CHECK (line_discount_type IN ('fixed', 'percentage'));
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS line_discount_value NUMERIC(12,2) CHECK (line_discount_value >= 0);

-- Check: the three columns should be listed
select column_name, data_type
from information_schema.columns
where table_name = 'order_items'
  and column_name in ('list_price_at_time_of_order', 'line_discount_type', 'line_discount_value');
