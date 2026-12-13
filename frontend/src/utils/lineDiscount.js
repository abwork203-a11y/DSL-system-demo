// Per-line discount maths for the order form and the request/order screens.
// Must match backend/src/utils/lineDiscount.js. The server recalculates every
// figure; this is only for what the screen shows while you type.
//   type 'fixed'      -> `value` is an amount off each unit
//   type 'percentage' -> `value` is a percent off each unit

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export function netUnitPrice(unitPrice, type, value) {
  const base = Number(unitPrice) || 0;
  const v = Number(value);
  if (!Number.isFinite(v) || v <= 0) return round2(base);
  const off = type === 'percentage' ? (base * Math.min(v, 100)) / 100 : Math.min(v, base);
  return round2(Math.max(0, base - off));
}

// An item on the order form: { price, quantity, line_discount_type, line_discount_value }
export function lineUnitPrice(item) {
  return netUnitPrice(item.price, item.line_discount_type, item.line_discount_value);
}

export function lineDiscountAmount(item) {
  return round2((Number(item.price) - lineUnitPrice(item)) * Number(item.quantity || 0));
}

export function isLineDiscountValid(item) {
  const raw = item.line_discount_value;
  if (raw === undefined || raw === null || raw === '') return true;
  const v = Number(raw);
  if (!Number.isFinite(v) || v < 0) return false;
  if (item.line_discount_type === 'percentage') return v <= 100;
  return v <= Number(item.price);
}

// "10%" or "260.00 off per unit" for a stored discount; '' when there is none.
export function lineDiscountLabel(type, value) {
  const v = Number(value);
  if (!type || !Number.isFinite(v) || v <= 0) return '';
  return type === 'percentage'
    ? `${v}% off`
    : `${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} off`;
}
