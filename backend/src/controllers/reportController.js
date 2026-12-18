const { asyncHandler } = require('../utils/asyncHandler');
const { getCreditDefaults } = require('../utils/creditTerms');

// Optional ?month=YYYY-MM filter shared by the report endpoints.
// monthStart('2026-09') -> '2026-09-01'. Anything invalid or missing -> null
// (meaning "no month filter"), so a bad value can never reach the database.
function monthStart(input) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(input || '') ? `${input}-01` : null;
}

// SQL for "this order falls inside the month that starts at parameter $n".
// A half-open range (>= first day, < first day of next month) so it is
// correct whether order_date is a date or a timestamp.
function inMonthSql(alias, n) {
  return `${alias}.order_date >= $${n}::date AND ${alias}.order_date < ($${n}::date + interval '1 month')`;
}

// Dashboard: high-level counts + this month's totals
const dashboardSummary = asyncHandler(async (req, res) => {
  const month = monthStart(req.query.month); // null = the current month
  // Sequential, not Promise.all: req.db is a single transaction-scoped client
  // (from withRls), and a single pg client can only run one query at a time.
  const orders = await req.db.query(`SELECT order_status, COUNT(*)::int AS count FROM orders GROUP BY order_status`);
  const receivables = await req.db.query(`SELECT COALESCE(SUM(balance), 0) AS total_outstanding FROM distributors WHERE balance > 0`);
  const distributors = await req.db.query(`SELECT status, COUNT(*)::int AS count FROM distributors GROUP BY status`);
  const monthSales = await req.db.query(`
    SELECT COALESCE(SUM(total), 0) AS total, COUNT(*)::int AS order_count
    FROM orders
    WHERE order_date >= date_trunc('month', COALESCE($1::date, CURRENT_DATE))
      AND order_date < date_trunc('month', COALESCE($1::date, CURRENT_DATE)) + interval '1 month'
      AND order_status != 'cancelled'
      AND payment_status != 'unpaid'
  `, [month]);

  // Unpaid credit orders past their due date (zone-filtered for reps by row-level security).
  // Orders made before due dates existed use order date + the distributor's credit days.
  const defaults = await getCreditDefaults(req.db);
  const overdue = await req.db.query(
    `SELECT COALESCE(SUM(o.total - o.amount_paid), 0) AS amount, COUNT(*)::int AS n
       FROM orders o
       JOIN distributors d ON d.id = o.distributor_id
       CROSS JOIN LATERAL (
         SELECT COALESCE(o.due_date, o.order_date::date + COALESCE(d.credit_days, $1::int)) AS due
       ) x
      WHERE o.payment_term = 'credit'
        AND o.order_status <> 'cancelled'
        AND o.payment_status <> 'paid'
        AND x.due < CURRENT_DATE`,
    [defaults.default_credit_days]
  );

  req.respond(200, {
    ordersByStatus: orders.rows,
    overdue: { amount: Number(overdue.rows[0].amount), count: overdue.rows[0].n },
    totalOutstanding: Number(receivables.rows[0].total_outstanding),
    distributorsByStatus: distributors.rows,
    currentMonth: {
      totalSales: Number(monthSales.rows[0].total),
      orderCount: monthSales.rows[0].order_count,
    },
  });
});

// Monthly sales trend, last N months (default 12)
const monthlySales = asyncHandler(async (req, res) => {
  const months = Number(req.query.months) || 12;
  const result = await req.db.query(
    `SELECT
       date_trunc('month', order_date) AS month,
       COALESCE(SUM(total), 0) AS total_sales,
       COUNT(*)::int AS order_count
     FROM orders
     WHERE order_date >= date_trunc('month', CURRENT_DATE) - ($1 || ' months')::interval
       AND order_status != 'cancelled'
     GROUP BY 1
     ORDER BY 1`,
    [months]
  );
  req.respond(200, result.rows);
});

// Sales performance by distributor
const performanceByDistributor = asyncHandler(async (req, res) => {
  const { date_from, date_to } = req.query;
  const clauses = ["o.order_status != 'cancelled'"];
  const params = [];
  if (date_from) {
    params.push(date_from);
    clauses.push(`o.order_date >= $${params.length}`);
  }
  if (date_to) {
    params.push(date_to);
    clauses.push(`o.order_date <= $${params.length}`);
  }

  const month = monthStart(req.query.month);
  if (month) {
    params.push(month);
    clauses.push(inMonthSql('o', params.length));
  }

  const result = await req.db.query(
    `SELECT d.id, d.name, d.zone, d.zone_id, d.balance,
            COUNT(o.id)::int AS order_count,
            COALESCE(SUM(o.total), 0) AS total_sales
     FROM distributors d
     LEFT JOIN orders o ON o.distributor_id = d.id AND ${clauses.join(' AND ')}
     GROUP BY d.id
     ORDER BY total_sales DESC`,
    params
  );
  req.respond(200, result.rows);
});

// IMPORTANT: this handler must remain admin-only (enforced in reportRoutes.js
// via requireRole('admin') before withRls). Under RLS, if a sales rep called
// this endpoint, the underlying `orders` query is already zone-filtered to
// ONLY that rep's own visible orders — so every OTHER rep's numbers would
// silently come back as zero, not as an access-denied error. A
// silently-wrong report is worse than a blocked one.
const performanceByRep = asyncHandler(async (req, res) => {
  const month = monthStart(req.query.month);
  const params = [];
  let monthClause = '';
  if (month) {
    params.push(month);
    // In the JOIN (not the WHERE) so reps with no sales that month still
    // appear in the list, with zeros, instead of vanishing.
    monthClause = ` AND ${inMonthSql('o', 1)}`;
  }

  const result = await req.db.query(
    `SELECT u.id, u.name,
            COUNT(o.id)::int AS order_count,
            COALESCE(SUM(o.total), 0) AS total_sales
     FROM users u
     LEFT JOIN orders o ON o.created_by = u.id AND o.order_status != 'cancelled'${monthClause}
     WHERE u.role = 'sales_rep'
     GROUP BY u.id
     ORDER BY total_sales DESC`,
    params
  );
  req.respond(200, result.rows);
});

// Top products by revenue
const topProducts = asyncHandler(async (req, res) => {
  const limit = Number(req.query.limit) || 10;
  const params = [limit];
  let monthClause = '';
  const month = monthStart(req.query.month);
  if (month) {
    params.push(month);
    monthClause = ` AND ${inMonthSql('o', 2)}`;
  }

  const result = await req.db.query(
    `SELECT p.id, p.name, m.name AS manufacturer_name,
            SUM(oi.quantity)::numeric AS total_quantity,
            SUM(oi.line_total)::numeric AS total_revenue
     FROM order_items oi
     JOIN products p ON p.id = oi.product_id
     JOIN manufacturers m ON m.id = p.manufacturer_id
     JOIN orders o ON o.id = oi.order_id AND o.order_status != 'cancelled'${monthClause}
     GROUP BY p.id, m.name
     ORDER BY total_revenue DESC
     LIMIT $1`,
    params
  );
  req.respond(200, result.rows);
});

module.exports = { dashboardSummary, monthlySales, performanceByDistributor, performanceByRep, topProducts };
