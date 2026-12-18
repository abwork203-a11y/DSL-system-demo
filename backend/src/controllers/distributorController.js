const { asyncHandler } = require('../utils/asyncHandler');
const { createRequest, normalizeDistributorPayload } = require('../services/requestService');
const { ApiError } = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { parsePagination, paginatedResponse } = require('../utils/pagination');
const { getUserZoneIds, assertZoneAllowed } = require('../utils/zoneAccess');
const {
  getCreditDefaults,
  withEffectiveCredit,
  getOverdueByDistributor,
  parseCreditLimit,
  parseCreditDays,
} = require('../utils/creditTerms');

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

// Adds the credit limit and days that apply (own value or the default), and any overdue amount.
async function attachCredit(db, rows) {
  const defaults = await getCreditDefaults(db);
  const overdue = await getOverdueByDistributor(db, rows.map((r) => r.id), defaults.default_credit_days);
  return rows.map((r) => ({
    ...withEffectiveCredit(r, defaults),
    overdue_amount: overdue.get(r.id)?.amount ?? 0,
    overdue_since: overdue.get(r.id)?.oldest ?? null,
  }));
}

const list = asyncHandler(async (req, res) => {
  const { search, status, zone_id } = req.query;
  const { page, pageSize, offset } = parsePagination(req.query);
  const clauses = [];
  const params = [];

  if (search) {
    params.push(`%${search}%`);
    clauses.push(`name ILIKE $${params.length}`);
  }
  if (status) {
    params.push(status);
    clauses.push(`status = $${params.length}`);
  }
  if (zone_id) {
    params.push(zone_id);
    clauses.push(`zone_id = $${params.length}`);
  }

  // Reps only see distributors in their own zones. The database enforces this
  // too (RLS) when connected as a non-superuser role; this keeps it true even
  // when it isn't.
  if (req.user.role !== 'admin') {
    params.push(await getUserZoneIds(req.db, req.user.id));
    clauses.push(`zone_id = ANY($${params.length}::int[])`);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const countResult = await req.db.query(`SELECT COUNT(*) FROM distributors ${where}`, params);
  const total = Number(countResult.rows[0].count);

  const result = await req.db.query(
    `SELECT * FROM distributors ${where} ORDER BY name LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, pageSize, offset]
  );
  req.respond(200, paginatedResponse(await attachCredit(req.db, result.rows), total, page, pageSize));
});

const getOne = asyncHandler(async (req, res) => {
  const result = await req.db.query('SELECT * FROM distributors WHERE id = $1', [req.params.id]);
  if (result.rows.length === 0) throw new ApiError(404, 'Distributor not found.');

  if (req.user.role !== 'admin') {
    const allowed = await getUserZoneIds(req.db, req.user.id);
    if (!allowed.includes(Number(result.rows[0].zone_id))) throw new ApiError(404, 'Distributor not found.');
  }

  const [withCredit] = await attachCredit(req.db, [result.rows[0]]);
  req.respond(200, withCredit);
});

const create = asyncHandler(async (req, res) => {
  const { name, contact_name, contact_phone, contact_email, zone_id, region, city, area, address } = req.body; 
  if (!name) throw new ApiError(400, 'name is required.');

  // Credit terms are the admin's to set. A blank value means "use the default".
  const creditLimit = req.user.role === 'admin' ? parseCreditLimit(req.body.credit_limit) : null;
  const creditDays = req.user.role === 'admin' ? parseCreditDays(req.body.credit_days) : null;

  // Sales reps don't add distributors directly: it becomes a pending request an
  // admin must approve. Nothing is created until then.
  if (req.user.role !== 'admin') {
    await assertZoneAllowed(req.db, req.user, zone_id);
    const payload = await normalizeDistributorPayload(req.db, req.user, req.body);
    const request = await createRequest(req.db, {
      type: 'distributor_create',
      requestedBy: req.user.id,
      distributorId: null,
      payload,
      reason: null,
    });
    req.afterCommit(() => {
      const io = req.app.get('io');
      if (io) io.emit('request:created', { requestId: request.id, type: 'distributor_create' });
    });
    return req.respond(202, { ...request, pending_approval: true });
  }

 const result = await req.db.query(
  `INSERT INTO distributors (
     name, contact_name, contact_phone, contact_email,
     zone_id, region, city, area, address, credit_limit, credit_days
   )
   VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
   RETURNING *`,
  [
    name,
    contact_name || null,
    contact_phone || null,
    contact_email || null,
    zone_id || null,
    region || null,
    city || null,
    area || null,
    address || null,
    creditLimit,
    creditDays
  ]
);
  await recordAudit(req.db, { userId: req.user.id, action: 'CREATE', entityType: 'distributor', entityId: result.rows[0].id, after: result.rows[0] });
  const [created] = await attachCredit(req.db, [result.rows[0]]);
  req.respond(201, created);
});

const update = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const {
  name,
  contact_name,
  contact_phone,
  contact_email,
  zone_id,
  region,
  city,
  area,
  address,
  status
} = req.body;
  if (status && !['active', 'inactive'].includes(status)) {
    throw new ApiError(400, 'status must be "active" or "inactive".');
  }

  const existing = await req.db.query('SELECT * FROM distributors WHERE id = $1', [id]);
  if (existing.rows.length === 0) throw new ApiError(404, 'Distributor not found.');

  // Credit terms: only an admin can change them (a rep's values are ignored, since
  // the edit form sends the whole record back). Sending a blank value resets that term
  // to the default; leaving the key out leaves it alone.
  const isAdmin = req.user.role === 'admin';
  const hasCreditLimit = isAdmin && hasOwn(req.body, 'credit_limit');
  const hasCreditDays = isAdmin && hasOwn(req.body, 'credit_days');
  const creditLimit = hasCreditLimit ? parseCreditLimit(req.body.credit_limit) : null;
  const creditDays = hasCreditDays ? parseCreditDays(req.body.credit_days) : null;

  // A rep can only edit distributors in their own zones, and can only move one
  // into another of their own zones (never clear the zone or use someone else's).
  if (req.user.role !== 'admin') {
    const allowed = await getUserZoneIds(req.db, req.user.id);
    if (!allowed.includes(Number(existing.rows[0].zone_id))) {
      throw new ApiError(404, 'Distributor not found.');
    }
    if (Object.prototype.hasOwnProperty.call(req.body, 'zone_id')) {
      await assertZoneAllowed(req.db, req.user, zone_id);
    }
  }

  const result = await req.db.query(
  `UPDATE distributors SET
     name = COALESCE($1, name),
     contact_name = COALESCE($2, contact_name),
     contact_phone = COALESCE($3, contact_phone),
     contact_email = COALESCE($4, contact_email),
     zone_id = CASE WHEN $12::boolean THEN $5 ELSE zone_id END,
     region = COALESCE($6, region),
     city = COALESCE($7, city),
     area = COALESCE($8, area),
     address = COALESCE($9, address),
     status = COALESCE($10, status),
     credit_limit = CASE WHEN $13::boolean THEN $14::numeric ELSE credit_limit END,
     credit_days = CASE WHEN $15::boolean THEN $16::int ELSE credit_days END
   WHERE id = $11
   RETURNING *`,
  [
    name || null,
    contact_name || null,
    contact_phone || null,
    contact_email || null,
    zone_id || null,
    region || null,
    city || null,
    area || null,
    address || null,
    status || null,
    id,
    // zone_id present in the body (even as null/'') means "set it" — that is how a zone gets cleared.
    // Omitting the key leaves the zone untouched.
    Object.prototype.hasOwnProperty.call(req.body, 'zone_id'),
    hasCreditLimit,
    creditLimit,
    hasCreditDays,
    creditDays,
  ]
);
  await recordAudit(req.db, { userId: req.user.id, action: 'UPDATE', entityType: 'distributor', entityId: id, before: existing.rows[0], after: result.rows[0] });
  const [updated] = await attachCredit(req.db, [result.rows[0]]);
  req.respond(200, updated);
});

const remove = asyncHandler(async (req, res) => {
  if (req.user.role !== 'admin') throw new ApiError(403, 'Only admins can delete distributors.');
  const { id } = req.params;
  const existing = await req.db.query('SELECT * FROM distributors WHERE id = $1', [id]);
  if (existing.rows.length === 0) throw new ApiError(404, 'Distributor not found.');

  await req.db.query('DELETE FROM distributors WHERE id = $1', [id]);
  await recordAudit(req.db, { userId: req.user.id, action: 'DELETE', entityType: 'distributor', entityId: id, before: existing.rows[0] });
  req.respondEnd(204);
});

module.exports = { list, getOne, create, update, remove };
