const { ApiError } = require('./ApiError');

// The admin's defaults, from the single credit_settings row. A distributor with
// no custom value of its own follows these.
async function getCreditDefaults(db) {
  const result = await db.query('SELECT default_credit_limit, default_credit_days FROM credit_settings WHERE id = 1');
  const row = result.rows[0] || {};
  return {
    default_credit_limit: row.default_credit_limit === null || row.default_credit_limit === undefined ? null : Number(row.default_credit_limit),
    default_credit_days: row.default_credit_days === null || row.default_credit_days === undefined ? null : Number(row.default_credit_days),
  };
}

// Adds the limit and days that actually apply to a distributor row:
// its own value when set, otherwise the default. null means "no limit" / "no due date".
function withEffectiveCredit(distributor, defaults) {
  return {
    ...distributor,
    effective_credit_limit:
      distributor.credit_limit !== null && distributor.credit_limit !== undefined
        ? Number(distributor.credit_limit)
        : defaults.default_credit_limit,
    effective_credit_days:
      distributor.credit_days !== null && distributor.credit_days !== undefined
        ? Number(distributor.credit_days)
        : defaults.default_credit_days,
  };
}

// Unpaid credit orders past their due date, per distributor:
// Map(distributor_id -> { amount, count, oldest }). `oldest` is 'YYYY-MM-DD'.
// Orders made before due dates existed fall back to order date + the distributor's days.
async function getOverdueByDistributor(db, distributorIds, defaultDays) {
  const ids = (distributorIds || []).map(Number).filter(Number.isInteger);
  const map = new Map();
  if (ids.length === 0) return map;

  const result = await db.query(
    `SELECT o.distributor_id,
            SUM(o.total - o.amount_paid) AS amount,
            COUNT(*)::int AS n,
            to_char(MIN(x.due), 'YYYY-MM-DD') AS oldest
       FROM orders o
       JOIN distributors d ON d.id = o.distributor_id
       CROSS JOIN LATERAL (
         SELECT COALESCE(o.due_date, o.order_date::date + COALESCE(d.credit_days, $2::int)) AS due
       ) x
      WHERE o.distributor_id = ANY($1::int[])
        AND o.payment_term = 'credit'
        AND o.order_status <> 'cancelled'
        AND o.payment_status <> 'paid'
        AND x.due < CURRENT_DATE
      GROUP BY o.distributor_id`,
    [ids, defaultDays]
  );
  for (const row of result.rows) {
    map.set(row.distributor_id, { amount: Number(row.amount), count: row.n, oldest: row.oldest });
  }
  return map;
}

// Blank means "use the default" (stored as null). Otherwise a number of 0 or more.
function parseCreditLimit(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new ApiError(400, 'Credit limit must be a number of 0 or more, or left blank.');
  return n;
}

// Blank means "use the default". Otherwise any whole number of 1 or more.
function parseCreditDays(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new ApiError(400, 'Credit days must be a whole number of 1 or more, or left blank.');
  return n;
}

module.exports = {
  getCreditDefaults,
  withEffectiveCredit,
  getOverdueByDistributor,
  parseCreditLimit,
  parseCreditDays,
};
