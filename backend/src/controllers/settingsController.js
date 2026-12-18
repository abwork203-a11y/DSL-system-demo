const { asyncHandler } = require('../utils/asyncHandler');
const { ApiError } = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { getCreditDefaults, parseCreditLimit, parseCreditDays } = require('../utils/creditTerms');

// Everyone signed in can read the defaults (they explain a distributor's credit terms).
const getCredit = asyncHandler(async (req, res) => {
  req.respond(200, await getCreditDefaults(req.db));
});

// Admin only. A blank field clears that default (no limit / no due date).
const updateCredit = asyncHandler(async (req, res) => {
  if (req.user.role !== 'admin') throw new ApiError(403, 'Only admins can change the credit defaults.');

  const limit = parseCreditLimit(req.body.default_credit_limit);
  const days = parseCreditDays(req.body.default_credit_days);
  const before = await getCreditDefaults(req.db);

  await req.db.query(
    `INSERT INTO credit_settings (id, default_credit_limit, default_credit_days, updated_by)
     VALUES (1, $1, $2, $3)
     ON CONFLICT (id) DO UPDATE
       SET default_credit_limit = EXCLUDED.default_credit_limit,
           default_credit_days = EXCLUDED.default_credit_days,
           updated_at = now(),
           updated_by = EXCLUDED.updated_by`,
    [limit, days, req.user.id]
  );

  const after = await getCreditDefaults(req.db);
  await recordAudit(req.db, {
    userId: req.user.id,
    action: 'UPDATE',
    entityType: 'credit_settings',
    entityId: 1,
    before,
    after,
  });

  req.respond(200, after);
});

module.exports = { getCredit, updateCredit };
