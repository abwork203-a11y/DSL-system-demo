const { ApiError } = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { createOrderWithLedger } = require('./ledgerService');
const { netUnitPrice, netUnitPriceLenient } = require('../utils/lineDiscount');
const { getCreditDefaults, getOverdueByDistributor } = require('../utils/creditTerms');

// Business logic for the requests/approval workflow (see
// docs/superpowers/specs/2026-10-12-requests-approval-design.md).
// Every function takes `db` (the transaction-scoped client from withRls) as its
// first argument, same convention as ledgerService.js, so callers control the
// transaction and RLS context.

const REQUEST_TYPES = ['order', 'credit_extension', 'price_override', 'distributor_create'];

// Validates a sales rep's "add this distributor" submission (arrives through
// POST /api/distributors) and returns the sanitized payload. A rep may only
// place the distributor in one of THEIR zones — otherwise it would be invisible
// to them after approval.
async function normalizeDistributorPayload(db, user, body) {
  const clean = (v, max = 200) => {
    if (v === undefined || v === null) return null;
    const s = String(v).trim();
    if (s.length > max) throw new ApiError(400, 'One of the fields is too long.');
    return s || null;
  };

  const name = clean(body.name);
  if (!name) throw new ApiError(400, 'name is required.');

  let zoneId = null;
  if (body.zone_id !== undefined && body.zone_id !== null && body.zone_id !== '') {
    zoneId = Number(body.zone_id);
    if (!Number.isInteger(zoneId) || zoneId < 1) throw new ApiError(400, 'zone_id must be a valid zone.');
    if (user.role !== 'admin') {
      const allowed = await db.query('SELECT 1 FROM user_zones WHERE user_id = $1 AND zone_id = $2', [user.id, zoneId]);
      if (allowed.rows.length === 0) throw new ApiError(403, 'You can only add distributors in your own zones.');
    }
  }

  return {
    name,
    contact_name: clean(body.contact_name),
    contact_phone: clean(body.contact_phone, 50),
    contact_email: clean(body.contact_email),
    zone_id: zoneId,
    region: clean(body.region),
    city: clean(body.city),
    area: clean(body.area),
    address: clean(body.address, 500),
  };
}

// Validates an order payload an admin has edited before it is sent back to the
// rep, and returns the clean version that gets stored. It checks the same things
// creating the order will check later, so a bad edit is refused now instead of
// failing when the rep accepts.
async function normalizeOrderPayload(db, distributorId, raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ApiError(400, 'payload must be an object.');

  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  if (rawItems.length === 0) throw new ApiError(400, 'An order needs at least one item.');

  const productIds = rawItems.map((i) => Number(i.product_id));
  if (!productIds.every(Number.isInteger)) throw new ApiError(400, 'Every item needs a valid product.');
  if (new Set(productIds).size !== productIds.length) throw new ApiError(400, 'A product can only appear once on an order.');

  const products = await db.query('SELECT id, name, price FROM products WHERE id = ANY($1::int[])', [productIds]);
  const productMap = new Map(products.rows.map((p) => [p.id, p]));

  const overrideIds = rawItems.map((i) => i.price_override_id).filter((x) => x !== undefined && x !== null).map(Number);
  const overrideMap = new Map();
  if (overrideIds.length > 0) {
    const found = await db.query(
      'SELECT id, product_id, distributor_id, price, active FROM price_overrides WHERE id = ANY($1::int[])',
      [overrideIds]
    );
    for (const row of found.rows) overrideMap.set(row.id, row);
  }

  let subtotal = 0;
  const items = rawItems.map((i) => {
    const product = productMap.get(Number(i.product_id));
    if (!product) throw new ApiError(400, `Product ${i.product_id} not found.`);

    const quantity = Number(i.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new ApiError(400, `The quantity for ${product.name} must be more than zero.`);
    }

    const item = { product_id: product.id, quantity };
    let listPrice = Number(product.price);

    if (i.price_override_id !== undefined && i.price_override_id !== null) {
      const o = overrideMap.get(Number(i.price_override_id));
      if (!o || !o.active || o.product_id !== product.id || o.distributor_id !== Number(distributorId)) {
        throw new ApiError(400, `The special price on ${product.name} is not valid for this distributor.`);
      }
      listPrice = Number(o.price);
      item.price_override_id = o.id;
    }

    const line = netUnitPrice(listPrice, i.line_discount_type, i.line_discount_value, product.name);
    if (line.type) {
      item.line_discount_type = line.type;
      item.line_discount_value = line.value;
    }
    subtotal += line.net * quantity;
    return item;
  });

  const discountType = raw.discount_type === 'percentage' ? 'percentage' : 'fixed';
  const discount = Number(raw.discount || 0);
  if (!Number.isFinite(discount) || discount < 0) throw new ApiError(400, 'The order discount must be a number of 0 or more.');
  if (discountType === 'percentage' && discount > 100) throw new ApiError(400, 'A percentage discount cannot be more than 100.');

  const freight = Number(raw.freight_cost || 0);
  if (!Number.isFinite(freight) || freight < 0) throw new ApiError(400, 'Freight must be a number of 0 or more.');

  if (!['cash', 'credit'].includes(raw.payment_term)) throw new ApiError(400, 'Payment term must be cash or credit.');

  const amountPaid = Number(raw.amount_paid || 0);
  if (!Number.isFinite(amountPaid) || amountPaid < 0) throw new ApiError(400, 'Amount paid must be a number of 0 or more.');

  const discountAmount = discountType === 'percentage' ? (subtotal * discount) / 100 : discount;
  const total = Math.max(0, subtotal - discountAmount + freight);
  if (amountPaid > total + 0.005) throw new ApiError(400, 'Amount paid cannot be more than the order total.');

  return {
    distributor_id: Number(distributorId),
    items,
    discount,
    discount_type: discountType,
    freight_cost: freight,
    payment_term: raw.payment_term,
    payment_status: raw.payment_status,
    amount_paid: amountPaid,
    notes: raw.notes ? String(raw.notes).slice(0, 2000) : null,
  };
}

// Validates and normalizes the type-specific payload for the two request types
// that are submitted through POST /api/requests. (Order payloads are validated
// by orderRoutes.js's createRules, since they arrive through POST /api/orders.)
async function normalizePayload(db, type, payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ApiError(400, 'payload must be an object.');
  }

  if (type === 'credit_extension') {
    const raw = payload.new_limit;
    const limit = Number(raw);
    if (raw === undefined || raw === null || raw === '' || !Number.isFinite(limit) || limit < 0) {
      throw new ApiError(400, 'payload.new_limit must be a number >= 0.');
    }
    return { new_limit: limit };
  }

  if (type === 'price_override') {
    const productId = Number(payload.product_id);
    const price = Number(payload.price);
    if (!Number.isInteger(productId) || productId < 1) {
      throw new ApiError(400, 'payload.product_id must be a valid product id.');
    }
    if (payload.price === undefined || payload.price === null || payload.price === '' || !Number.isFinite(price) || price < 0) {
      throw new ApiError(400, 'payload.price must be a number >= 0.');
    }
    const product = await db.query('SELECT id FROM products WHERE id = $1', [productId]);
    if (product.rows.length === 0) {
      throw new ApiError(400, `Product ${productId} not found.`);
    }
    return { product_id: productId, price };
  }

  throw new ApiError(400, `Unsupported request type: ${type}`);
}

// Inserts a pending request. A rep can only file a request against a
// distributor in one of their own zones. RLS (requests_insert) enforces that
// too, but only when the app connects as a non-superuser role, so the lookup
// below checks it explicitly and answers "not visible to you" with a 404.
async function createRequest(db, { type, requestedBy, distributorId, payload, reason = null }) {
  if (!REQUEST_TYPES.includes(type)) {
    throw new ApiError(400, `Invalid request type: ${type}`);
  }

  if (type === 'distributor_create') {
    distributorId = null; // the distributor doesn't exist until an admin approves
  } else {
    const distributor = await db.query(
      `SELECT d.id
         FROM distributors d
        WHERE d.id = $1
          AND (
            EXISTS (SELECT 1 FROM users u WHERE u.id = $2 AND u.role = 'admin')
            OR d.zone_id IN (SELECT zone_id FROM user_zones WHERE user_id = $2)
          )`,
      [distributorId, requestedBy]
    );
    if (distributor.rows.length === 0) {
      throw new ApiError(404, `Distributor ${distributorId} not found.`);
    }
  }

  const result = await db.query(
    `INSERT INTO requests (type, requested_by, distributor_id, payload, reason)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [type, requestedBy, distributorId, JSON.stringify(payload), reason]
  );
  const request = result.rows[0];

  await recordAudit(db, {
    userId: requestedBy,
    action: 'CREATE',
    entityType: 'request',
    entityId: request.id,
    after: request,
  });

  return request;
}

// A rep's zones can change between submitting a request and an admin approving
// it. Before applying anything, confirm the rep who asked still covers the
// zone involved (the new distributor's zone, or the existing distributor's).
// If not, the approval is refused and the request stays pending; the admin
// can reject it, or restore the zone and ask the rep to resubmit.
async function assertRequesterStillInZone(db, request) {
  const requester = await db.query('SELECT role FROM users WHERE id = $1', [request.requested_by]);
  if (requester.rows.length === 0 || requester.rows[0].role === 'admin') return;

  let zoneId;
  if (request.type === 'distributor_create') {
    zoneId = request.payload.zone_id;
  } else {
    const distributor = await db.query('SELECT zone_id FROM distributors WHERE id = $1', [request.distributor_id]);
    zoneId = distributor.rows[0] ? distributor.rows[0].zone_id : null;
  }
  if (zoneId === null || zoneId === undefined) return;

  const allowed = await db.query(
    'SELECT 1 FROM user_zones WHERE user_id = $1 AND zone_id = $2',
    [request.requested_by, zoneId]
  );
  if (allowed.rows.length === 0) {
    throw new ApiError(409, 'The rep who submitted this request is no longer assigned to this zone. Reject it, or restore the zone and ask them to resubmit.');
  }
}

// Carries out the real-world effect of an approved request. Runs inside the
// approve transaction: if anything here throws, the whole approval (including
// the status change) rolls back and the request stays pending.
// Returns { resultId, order? } — resultId is stored on the request.
async function applyRequest(db, request, approverId) {
  await assertRequesterStillInZone(db, request);

  const p = request.payload;

  if (request.type === 'order') {
    const order = await createOrderWithLedger(db, {
      distributorId: request.distributor_id,
      createdBy: request.requested_by, // attributed to the rep who asked, not the approving admin
      items: p.items,
      discount: p.discount,
      discountType: p.discount_type || 'fixed',
      freightCost: p.freight_cost,
      paymentTerm: p.payment_term,
      paymentStatus: p.payment_status,
      amountPaid: p.amount_paid || 0,
      notes: p.notes,
    });
    return { resultId: order.id, order };
  }

  if (request.type === 'distributor_create') {
    const inserted = await db.query(
      `INSERT INTO distributors (name, contact_name, contact_phone, contact_email, zone_id, region, city, area, address)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [p.name, p.contact_name, p.contact_phone, p.contact_email, p.zone_id, p.region, p.city, p.area, p.address]
    );
    await recordAudit(db, {
      userId: approverId,
      action: 'CREATE',
      entityType: 'distributor',
      entityId: inserted.rows[0].id,
      after: inserted.rows[0],
    });
    return { resultId: inserted.rows[0].id };
  }

  if (request.type === 'credit_extension') {
    const updated = await db.query(
      'UPDATE distributors SET credit_limit = $1 WHERE id = $2 RETURNING id',
      [p.new_limit, request.distributor_id]
    );
    if (updated.rows.length === 0) throw new ApiError(404, 'Distributor not found.');
    return { resultId: updated.rows[0].id };
  }

  if (request.type === 'price_override') {
    const upserted = await db.query(
      `INSERT INTO price_overrides (distributor_id, product_id, price, approved_by, request_id, active)
       VALUES ($1, $2, $3, $4, $5, true)
       ON CONFLICT (distributor_id, product_id)
       DO UPDATE SET price = EXCLUDED.price,
                     approved_by = EXCLUDED.approved_by,
                     request_id = EXCLUDED.request_id,
                     active = true,
                     created_at = now()
       RETURNING id`,
      [request.distributor_id, p.product_id, p.price, approverId, request.id]
    );
    return { resultId: upserted.rows[0].id };
  }

  throw new ApiError(400, `Unsupported request type: ${request.type}`);
}

// Rough order total from CURRENT prices (honouring any price overrides), used
// only to warn an admin that approving would exceed a credit limit. The
// authoritative total is still computed by createOrderWithLedger at approval.
async function estimateOrderTotal(db, payload) {
  const items = Array.isArray(payload.items) ? payload.items : [];
  if (items.length === 0) return 0;

  const productIds = items.map((i) => Number(i.product_id)).filter(Number.isInteger);
  const prices = await db.query('SELECT id, price FROM products WHERE id = ANY($1::int[])', [productIds]);
  const priceMap = new Map(prices.rows.map((p) => [p.id, Number(p.price)]));

  const overrideIds = items
    .map((i) => i.price_override_id)
    .filter((id) => id !== undefined && id !== null)
    .map(Number)
    .filter(Number.isInteger);
  const overrideMap = new Map();
  if (overrideIds.length > 0) {
    const overrides = await db.query(
      'SELECT id, price, active FROM price_overrides WHERE id = ANY($1::int[])',
      [overrideIds]
    );
    for (const row of overrides.rows) overrideMap.set(row.id, row);
  }

  let subtotal = 0;
  for (const item of items) {
    const override = item.price_override_id != null ? overrideMap.get(Number(item.price_override_id)) : null;
    const listUnit = override && override.active ? Number(override.price) : priceMap.get(Number(item.product_id)) || 0;
    const unit = netUnitPriceLenient(listUnit, item.line_discount_type, item.line_discount_value);
    subtotal += unit * Number(item.quantity || 0);
  }

  const discount = Number(payload.discount || 0);
  const discountAmount = payload.discount_type === 'percentage' ? (subtotal * discount) / 100 : discount;
  return Math.max(0, subtotal - discountAmount + Number(payload.freight_cost || 0));
}

// Soft guardrails (never block approval) for a pending order request:
//  - the order would push the distributor past their credit limit (their own, or the default)
//  - a credit order for a distributor who already has overdue credit orders
async function computeWarnings(db, request) {
  if (!['pending', 'awaiting_rep'].includes(request.status) || request.type !== 'order') return [];

  const result = await db.query('SELECT balance, credit_limit, credit_days FROM distributors WHERE id = $1', [request.distributor_id]);
  const distributor = result.rows[0];
  if (!distributor) return [];

  const defaults = await getCreditDefaults(db);
  const warnings = [];

  const rawLimit = distributor.credit_limit !== null && distributor.credit_limit !== undefined
    ? distributor.credit_limit
    : defaults.default_credit_limit;

  if (rawLimit !== null && rawLimit !== undefined) {
    const total = await estimateOrderTotal(db, request.payload);
    const projected = Number((Number(distributor.balance) + total - Number(request.payload.amount_paid || 0)).toFixed(2));
    const limit = Number(rawLimit);

    if (projected > limit) {
      warnings.push({
        code: 'credit_limit_exceeded',
        message: `Approving this order would put the distributor's balance at ${projected.toFixed(2)}, over their credit limit of ${limit.toFixed(2)}.`,
        projected_balance: projected,
        credit_limit: limit,
      });
    }
  }

  if (request.payload.payment_term === 'credit') {
    const overdue = await getOverdueByDistributor(db, [request.distributor_id], defaults.default_credit_days);
    const o = overdue.get(Number(request.distributor_id));
    if (o && o.amount > 0) {
      warnings.push({
        code: 'credit_overdue',
        message: `This distributor has ${o.amount.toFixed(2)} overdue on ${o.count} credit order${o.count === 1 ? '' : 's'}, the oldest due on ${o.oldest}.`,
        overdue_amount: o.amount,
        oldest_due: o.oldest,
      });
    }
  }

  return warnings;
}

module.exports = {
  REQUEST_TYPES,
  normalizePayload,
  normalizeDistributorPayload,
  normalizeOrderPayload,
  createRequest,
  applyRequest,
  estimateOrderTotal,
  computeWarnings,
};
