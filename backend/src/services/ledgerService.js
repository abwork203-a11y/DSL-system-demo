const { ApiError } = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { netUnitPrice } = require('../utils/lineDiscount');

/**
 * Posts a single ledger entry for a distributor and keeps distributors.balance
 * in sync, atomically. Must be called with a `client` that is inside an
 * active transaction (BEGIN already issued by the caller).
 *
 * Convention: balance = total the distributor OWES us.
 *   - type 'debit'  -> balance increases (an order was placed / invoiced)
 *   - type 'credit' -> balance decreases (a payment was received)
 *
 * Locks the distributor row FOR UPDATE first so concurrent order/payment
 * writes for the same distributor can't race and produce a wrong running
 * balance.
 */
async function postLedgerEntry(client, { distributorId, orderId = null, type, amount, note = null, userId = null }) {
  if (!['debit', 'credit'].includes(type)) {
    throw new ApiError(400, `Invalid ledger entry type: ${type}`);
  }
  if (!(amount > 0)) {
    throw new ApiError(400, 'Ledger entry amount must be greater than zero.');
  }

  const distResult = await client.query(
    'SELECT id, balance FROM distributors WHERE id = $1 FOR UPDATE',
    [distributorId]
  );
  if (distResult.rows.length === 0) {
    throw new ApiError(404, `Distributor ${distributorId} not found.`);
  }

  const currentBalance = Number(distResult.rows[0].balance);
  const delta = type === 'debit' ? Number(amount) : -Number(amount);
  const newBalance = Number((currentBalance + delta).toFixed(2));

  const ledgerResult = await client.query(
    `INSERT INTO ledger (distributor_id, order_id, type, amount, running_balance, note, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [distributorId, orderId, type, amount, newBalance, note, userId]
  );

  await client.query('UPDATE distributors SET balance = $1 WHERE id = $2', [newBalance, distributorId]);

  return ledgerResult.rows[0];
}

/**
 * Creates an order + its line items + the resulting ledger debit (and, if the
 * order was paid at creation time, the offsetting credit) as a single
 * transaction. Caller is responsible for BEGIN/COMMIT/ROLLBACK.
 *
 * items: [{ product_id, quantity, price_override_id?, line_discount_type?, line_discount_value? }]
 * A line discount (per unit, fixed amount or percent) comes off the unit price
 * before it is stored, so price_at_time_of_order is what the distributor pays.
 */
async function createOrderWithLedger(client, {
  distributorId,
  createdBy,
  items,
  discount = 0,
  discountType = 'fixed',
  freightCost = 0,
  paymentTerm,
  paymentStatus = 'unpaid',
  amountPaid = 0,
  notes = null,
}) {
  if (!items || items.length === 0) {
    throw new ApiError(400, 'An order must have at least one line item.');
  }
  if (!['cash', 'credit'].includes(paymentTerm)) {
    throw new ApiError(400, `Invalid payment term: ${paymentTerm}`);
  }
  if (!['fixed', 'percentage'].includes(discountType)) {
    throw new ApiError(400, `Invalid discount_type: ${discountType}`);
  }

  // Lock + validate distributor
  const distResult = await client.query('SELECT id, status FROM distributors WHERE id = $1 FOR UPDATE', [distributorId]);
  if (distResult.rows.length === 0) {
    throw new ApiError(404, `Distributor ${distributorId} not found.`);
  }
  if (distResult.rows[0].status !== 'active') {
    throw new ApiError(400, 'Cannot place an order for an inactive distributor.');
  }

  // Resolve product prices + manufacturers as of right now (snapshotted onto order_items)
  const productIds = items.map((i) => i.product_id);
  const productResult = await client.query(
    `SELECT id, manufacturer_id, price, retail_price, is_active FROM products WHERE id = ANY($1::int[])`,
    [productIds]
  );
  const productMap = new Map(productResult.rows.map((p) => [p.id, p]));

  // Optional per-line special price (price_override_id). It is only honoured
  // if it is an ACTIVE price_overrides row for this exact distributor +
  // product, so a caller can never smuggle in an arbitrary unit price.
  const overrideIds = items
    .map((i) => i.price_override_id)
    .filter((id) => id !== undefined && id !== null);
  const overrideMap = new Map();
  if (overrideIds.length > 0) {
    const overrideResult = await client.query(
      `SELECT id, distributor_id, product_id, price, active FROM price_overrides WHERE id = ANY($1::int[])`,
      [overrideIds]
    );
    for (const row of overrideResult.rows) overrideMap.set(row.id, row);
  }

  let subtotal = 0;
  const resolvedItems = items.map((item) => {
    const product = productMap.get(item.product_id);
    if (!product) {
      throw new ApiError(400, `Product ${item.product_id} not found.`);
    }
    if (!product.is_active) {
      throw new ApiError(400, `Product ${item.product_id} is inactive and cannot be ordered.`);
    }
    if (!(item.quantity > 0)) {
      throw new ApiError(400, `Quantity for product ${item.product_id} must be greater than zero.`);
    }

    let unitPrice = product.price;
    if (item.price_override_id !== undefined && item.price_override_id !== null) {
      const override = overrideMap.get(Number(item.price_override_id));
      if (
        !override ||
        !override.active ||
        override.distributor_id !== Number(distributorId) ||
        override.product_id !== product.id
      ) {
        throw new ApiError(400, `Price override ${item.price_override_id} is not valid for this distributor and product.`);
      }
      unitPrice = override.price;
    }

    // Optional per-line discount, applied to the unit price (catalog or approved special price).
    const listPrice = Number(unitPrice);
    const line = netUnitPrice(listPrice, item.line_discount_type, item.line_discount_value, `product ${item.product_id}`);

    const lineTotal = line.net * Number(item.quantity);
    subtotal += lineTotal;
    return {
      product_id: product.id,
      manufacturer_id: product.manufacturer_id,
      quantity: item.quantity,
      price_at_time_of_order: line.net,
      retail_price_at_time_of_order: product.retail_price,
      list_price_at_time_of_order: listPrice,
      line_discount_type: line.type,
      line_discount_value: line.value,
    };
  });

  subtotal = Number(subtotal.toFixed(2));

  // Turn the raw `discount` value into an actual dollar amount to subtract.
  // 'fixed' is unchanged existing behavior — the number IS the dollar amount.
  // 'percentage' means `discount` is e.g. 10 for "10%", not $10 — so it has
  // to be validated as a 0-100 range and converted against the subtotal.
  // The route-level validator already rejects a negative `discount` for
  // normal API traffic, but this service function is the actual source of
  // truth — checking again here means a negative discount can never be
  // stored regardless of what calls this function.
  if (Number(discount) < 0) {
    throw new ApiError(400, 'Discount cannot be negative.');
  }
  let discountAmount;
  if (discountType === 'percentage') {
    if (Number(discount) > 100) {
      throw new ApiError(400, 'Percentage discount must be between 0 and 100.');
    }
    discountAmount = Number((subtotal * (Number(discount) / 100)).toFixed(2));
  } else {
    discountAmount = Number(discount);
  }

  const total = Number((subtotal - discountAmount + Number(freightCost)).toFixed(2));
  if (total < 0) {
    throw new ApiError(400, 'Discount cannot exceed subtotal + freight.');
  }
  if (Number(amountPaid) > total) {
    throw new ApiError(400, 'Amount paid cannot exceed order total.');
  }

  // Derive a consistent payment_status from amountPaid rather than trusting the client blindly
  let resolvedPaymentStatus = 'unpaid';
  if (Number(amountPaid) >= total && total > 0) resolvedPaymentStatus = 'paid';
  else if (Number(amountPaid) > 0) resolvedPaymentStatus = 'partial';
  else resolvedPaymentStatus = paymentStatus === 'paid' && total === 0 ? 'paid' : 'unpaid';

  const orderInsert = await client.query(
    `INSERT INTO orders
       (order_number, distributor_id, created_by, subtotal, discount, discount_type, freight_cost, total,
        payment_term, payment_status, amount_paid, order_status, notes)
     VALUES ('PENDING', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'pending', $11)
     RETURNING *`,
    [distributorId, createdBy, subtotal, discount, discountType, freightCost, total, paymentTerm, resolvedPaymentStatus, amountPaid, notes]
  );
  const order = orderInsert.rows[0];

  const orderNumber = `ORD-${String(order.id).padStart(6, '0')}`;
  await client.query('UPDATE orders SET order_number = $1 WHERE id = $2', [orderNumber, order.id]);
  order.order_number = orderNumber;

  // A credit order gets a due date: today plus the distributor's credit days (or the default).
  if (paymentTerm === 'credit') {
    const terms = await client.query(
      `SELECT COALESCE(d.credit_days, cs.default_credit_days) AS days
         FROM distributors d
         LEFT JOIN credit_settings cs ON cs.id = 1
        WHERE d.id = $1`,
      [distributorId]
    );
    const days = terms.rows[0] ? terms.rows[0].days : null;
    if (days !== null && days !== undefined) {
      const due = await client.query(
        "UPDATE orders SET due_date = CURRENT_DATE + $2::int WHERE id = $1 RETURNING to_char(due_date, 'YYYY-MM-DD') AS due_date",
        [order.id, days]
      );
      order.due_date = due.rows[0].due_date;
    }
  }

  for (const item of resolvedItems) {
    await client.query(
      `INSERT INTO order_items
         (order_id, product_id, manufacturer_id, quantity, price_at_time_of_order, retail_price_at_time_of_order,
          list_price_at_time_of_order, line_discount_type, line_discount_value)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [order.id, item.product_id, item.manufacturer_id, item.quantity, item.price_at_time_of_order, item.retail_price_at_time_of_order,
       item.list_price_at_time_of_order, item.line_discount_type, item.line_discount_value]
    );
  }

  // Post the debit for the full order total (distributor now owes this)
  if (total > 0) {
    await postLedgerEntry(client, {
      distributorId,
      orderId: order.id,
      type: 'debit',
      amount: total,
      note: `Order ${orderNumber}`,
      userId: createdBy,
    });
  }

  // If some/all of it was paid at the point of sale, post the offsetting credit
  if (Number(amountPaid) > 0) {
    await postLedgerEntry(client, {
      distributorId,
      orderId: order.id,
      type: 'credit',
      amount: amountPaid,
      note: `Payment at time of order ${orderNumber}`,
      userId: createdBy,
    });
  }

  await recordAudit(client, {
    userId: createdBy,
    action: 'CREATE',
    entityType: 'order',
    entityId: order.id,
    after: order,
  });

  return { ...order, items: resolvedItems };
}

/**
 * Records an additional payment against an existing order (e.g. a distributor
 * paying down a credit order later). Updates order.amount_paid/payment_status
 * and posts the matching ledger credit.
 */
async function recordPayment(client, { orderId, amount, note = null, userId = null }) {
  if (!(amount > 0)) {
    throw new ApiError(400, 'Payment amount must be greater than zero.');
  }

  const orderResult = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
  if (orderResult.rows.length === 0) {
    throw new ApiError(404, `Order ${orderId} not found.`);
  }
  const order = orderResult.rows[0];

  // A cancelled order has already had its outstanding balance reversed on
  // the ledger — recording a new payment against it now would post an
  // additional credit on top of that reversal, double-crediting the
  // distributor's balance for a transaction that's supposed to be closed.
  if (order.order_status === 'cancelled') {
    throw new ApiError(400, 'Cannot record a payment against a cancelled order.');
  }

  const newAmountPaid = Number((Number(order.amount_paid) + Number(amount)).toFixed(2));
  if (newAmountPaid > Number(order.total)) {
    throw new ApiError(400, 'Payment would exceed the order total.');
  }

  const newStatus = newAmountPaid >= Number(order.total) ? 'paid' : newAmountPaid > 0 ? 'partial' : 'unpaid';

  await client.query(
    'UPDATE orders SET amount_paid = $1, payment_status = $2 WHERE id = $3',
    [newAmountPaid, newStatus, orderId]
  );

  const entry = await postLedgerEntry(client, {
    distributorId: order.distributor_id,
    orderId: order.id,
    type: 'credit',
    amount,
    note: note || `Payment for ${order.order_number}`,
    userId,
  });

  await recordAudit(client, {
    userId,
    action: 'PAYMENT',
    entityType: 'order',
    entityId: order.id,
    before: { amount_paid: order.amount_paid, payment_status: order.payment_status },
    after: { amount_paid: newAmountPaid, payment_status: newStatus },
  });

  return { order: { ...order, amount_paid: newAmountPaid, payment_status: newStatus }, ledgerEntry: entry };
}

/**
 * Cancels an order WITHOUT deleting any history. Always fully reverses the
 * order's effect on the distributor's ledger balance — if the order had
 * already been paid (in full or in part), that payment is treated as
 * REFUNDED to the distributor outside this system, not kept as a credit
 * toward future orders. The balance always ends up exactly where it was
 * before this order ever existed, which is the append-only-safe way to
 * "undo" an order's effect on the ledger.
 */
async function cancelOrder(client, { orderId, userId }) {
  const orderResult = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
  if (orderResult.rows.length === 0) {
    throw new ApiError(404, `Order ${orderId} not found.`);
  }
  const order = orderResult.rows[0];

  if (order.order_status === 'cancelled') {
    throw new ApiError(400, 'This order is already cancelled.');
  }

  // Policy: cancelling always fully unwinds the order's effect on the
  // ledger. Any amount already paid is treated as REFUNDED to the
  // distributor outside this system (cash/bank transfer, tracked
  // elsewhere) — not kept as a credit toward future orders. If a given
  // cancellation should instead leave the payment as a credit-forward, don't
  // use this action; post a manual adjusting entry instead.
  const amountPaid = Number(order.amount_paid);
  const netOutstanding = Number((Number(order.total) - amountPaid).toFixed(2));

  if (netOutstanding > 0) {
    await postLedgerEntry(client, {
      distributorId: order.distributor_id,
      orderId: order.id,
      type: 'credit',
      amount: netOutstanding,
      // Called out explicitly whenever a payment was involved, so anyone
      // reading the ledger later can see this reversal also covers a refund
      // of what was already paid — not just "the unpaid part went away."
      note: amountPaid > 0
        ? `Cancellation reversal for ${order.order_number} (includes refund of ${amountPaid.toFixed(2)} already paid)`
        : `Cancellation reversal for ${order.order_number}`,
      userId,
    });
  }
  // If the order was paid IN FULL before being cancelled, netOutstanding is
  // 0 — the debit and the original payment credit already net to zero on
  // the running balance, so no further ledger entry is needed to keep the
  // balance correct. But a real refund of the full amount still happened,
  // and with no ledger entry to show it (postLedgerEntry can't post a
  // zero-amount row), that fact would otherwise leave no trace anywhere.
  // The audit record below is what captures it in that case.

  const updateResult = await client.query(
    `UPDATE orders SET order_status = 'cancelled' WHERE id = $1 RETURNING *`,
    [orderId]
  );

  await recordAudit(client, {
    userId,
    action: 'CANCEL',
    entityType: 'order',
    entityId: orderId,
    before: { order_status: order.order_status },
    after: {
      order_status: 'cancelled',
      ...(amountPaid > 0 ? { amount_refunded: amountPaid } : {}),
    },
  });

  return updateResult.rows[0];
}

/**
 * A hard delete — actually removes the order and its ledger entries, rather
 * than just marking it cancelled. Only ever safe if NOTHING has happened to
 * this distributor's ledger since this order's entries were posted, because
 * every later ledger row's stored running_balance was computed assuming this
 * order's entries came before it. Deleting out from under that would leave
 * every later running_balance silently wrong.
 */
async function deleteOrder(client, { orderId, userId }) {
  const orderResult = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
  if (orderResult.rows.length === 0) {
    throw new ApiError(404, `Order ${orderId} not found.`);
  }
  const order = orderResult.rows[0];

  // Lock the distributor row too — we're about to directly overwrite its
  // balance, so no concurrent order/payment for this distributor should be
  // able to interleave with this delete.
  await client.query('SELECT id FROM distributors WHERE id = $1 FOR UPDATE', [order.distributor_id]);

  const ledgerEntries = await client.query('SELECT * FROM ledger WHERE order_id = $1', [orderId]);

  if (ledgerEntries.rows.length > 0) {
    const highestOwnEntryId = Math.max(...ledgerEntries.rows.map((r) => r.id));
    const newerActivity = await client.query(
      'SELECT id FROM ledger WHERE distributor_id = $1 AND id > $2 LIMIT 1',
      [order.distributor_id, highestOwnEntryId]
    );
    if (newerActivity.rows.length > 0) {
      throw new ApiError(
        409,
        "This order can't be safely deleted because the distributor has newer ledger activity since it — deleting it now would corrupt their running balance history. Use Cancel instead, which is always safe."
      );
    }
  }

  // Safe to proceed: unwind this order's exact net effect on the balance,
  // then remove its ledger trail and the order itself.
  const netEffect = ledgerEntries.rows.reduce((sum, entry) => {
    const amount = Number(entry.amount);
    return sum + (entry.type === 'debit' ? amount : -amount);
  }, 0);

  if (netEffect !== 0) {
    const distResult = await client.query('SELECT balance FROM distributors WHERE id = $1', [order.distributor_id]);
    const newBalance = Number((Number(distResult.rows[0].balance) - netEffect).toFixed(2));
    await client.query('UPDATE distributors SET balance = $1 WHERE id = $2', [newBalance, order.distributor_id]);
  }

  await client.query('DELETE FROM ledger WHERE order_id = $1', [orderId]);

  await recordAudit(client, {
    userId,
    action: 'DELETE',
    entityType: 'order',
    entityId: orderId,
    before: order,
  });

  // order_items rows are removed automatically via ON DELETE CASCADE on
  // order_items.order_id — confirm this exists in schema.sql before relying
  // on it; if it doesn't, order_items must be deleted explicitly here first.
  await client.query('DELETE FROM orders WHERE id = $1', [orderId]);

  return { deleted: true, orderId };
}

module.exports = { postLedgerEntry, createOrderWithLedger, recordPayment, cancelOrder, deleteOrder };
