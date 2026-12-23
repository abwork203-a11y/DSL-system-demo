const bcrypt = require('bcryptjs');
const { pool } = require('../config/db');
const { asyncHandler } = require('../utils/asyncHandler');
const { ApiError } = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { invalidatePrefix } = require('../utils/cache');

// In-app data reset for the demo. Two modes:
//
//   transactions  wipes orders, order items, the ledger, requests, special prices and
//                 saved order drafts, and sets every distributor and manufacturer
//                 balance to zero. Distributors, products, manufacturers and accounts stay.
//   full          also deletes distributors, products, manufacturers and every sales rep
//                 account. Admin accounts, zones, credit defaults, the audit log and the
//                 backup history stay.
//
// Safeguards: admin only; switched off unless ALLOW_DATA_RESET=true is set on the server;
// the caller must type the confirmation phrase AND re-enter their password; everything runs
// in one transaction, so a failure leaves the data as it was.
//
// This uses the pool directly (not withRls) on purpose: restarting the id counters (so order
// numbers begin again at ORD-000001) needs TRUNCATE, which the restricted app_runtime role
// is not allowed to do. It works with the owner connection the app uses today.

const PHRASES = {
  transactions: 'RESET TRANSACTIONS',
  full: 'DELETE ALL DATA',
};

const resetEnabled = () => process.env.ALLOW_DATA_RESET === 'true';

function requireAdmin(req) {
  if (!req.user || req.user.role !== 'admin') throw new ApiError(403, 'Only admins can reset data.');
}

// What the reset page shows: whether it is allowed, the phrases to type, and current counts.
const status = asyncHandler(async (req, res) => {
  requireAdmin(req);
  const counts = await pool.query(
    `SELECT (SELECT COUNT(*) FROM orders)::int AS orders,
            (SELECT COUNT(*) FROM ledger)::int AS ledger_entries,
            (SELECT COUNT(*) FROM requests)::int AS requests,
            (SELECT COUNT(*) FROM distributors)::int AS distributors,
            (SELECT COUNT(*) FROM products)::int AS products,
            (SELECT COUNT(*) FROM manufacturers)::int AS manufacturers,
            (SELECT COUNT(*) FROM users WHERE role <> 'admin')::int AS sales_reps`
  );
  res.json({ enabled: resetEnabled(), phrases: PHRASES, counts: counts.rows[0] });
});

const run = asyncHandler(async (req, res) => {
  requireAdmin(req);

  if (!resetEnabled()) {
    throw new ApiError(403, 'Data reset is turned off on this server. Set ALLOW_DATA_RESET=true in the environment to allow it.');
  }

  const { mode, confirm, password } = req.body || {};
  if (!PHRASES[mode]) throw new ApiError(400, 'mode must be "transactions" or "full".');
  if (confirm !== PHRASES[mode]) throw new ApiError(400, 'Type the confirmation phrase exactly as shown.');
  if (!password) throw new ApiError(400, 'Enter your password to confirm.');

  // 403, not 401: a wrong password here must not look like an expired session to the app.
  const found = await pool.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  const passwordOk = found.rows[0] && (await bcrypt.compare(String(password), found.rows[0].password_hash));
  if (!passwordOk) throw new ApiError(403, 'Your password is incorrect.');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL statement_timeout = '60s'"); // the pool default (15s) is for normal requests

    if (mode === 'transactions') {
      // Every table that points at orders or requests is in the list, so no CASCADE is needed.
      await client.query('TRUNCATE TABLE ledger, order_items, orders, requests, price_overrides, order_drafts RESTART IDENTITY');
      await client.query('UPDATE distributors SET balance = 0');
      await client.query('UPDATE manufacturers SET balance = 0');
    } else {
      await client.query(
        `TRUNCATE TABLE ledger, order_items, orders, requests, price_overrides, order_drafts,
                        products, manufacturers, distributors
         RESTART IDENTITY`
      );
      // Their zone assignments, drafts and so on go with them. Audit rows keep their text,
      // with the user link cleared.
      await client.query("DELETE FROM users WHERE role <> 'admin'");
      await client.query(
        `SELECT setval(pg_get_serial_sequence('users', 'id'),
                       (SELECT COALESCE(MAX(id), 1) FROM users),
                       (SELECT COUNT(*) > 0 FROM users))`
      );
    }

    await recordAudit(client, {
      userId: req.user.id,
      action: 'RESET',
      entityType: 'system',
      entityId: null,
      after: { mode },
    });

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  invalidatePrefix('route:/api'); // cached dashboard and report numbers are now wrong
  res.json({ ok: true, mode });
});

module.exports = { status, run };
