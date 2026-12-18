const { ApiError } = require('./ApiError');

const round2 = (n) => Number(Number(n).toFixed(2));

// Price per unit after a per-line discount.
//   type  'fixed'      -> `value` is an amount taken off each unit
//   type  'percentage' -> `value` is a percent (0-100) taken off each unit
// No discount (empty or 0) returns the unit price unchanged.
// Strict: throws a 400 for anything invalid. Used when an order is created.
function netUnitPrice(unitPrice, type, value, label = 'item') {
  const base = Number(unitPrice);
  if (value === undefined || value === null || value === '' || Number(value) === 0) {
    return { net: round2(base), type: null, value: null };
  }

  const v = Number(value);
  if (!Number.isFinite(v) || v < 0) {
    throw new ApiError(400, `The discount for ${label} must be a number of 0 or more.`);
  }
  if (!['fixed', 'percentage'].includes(type)) {
    throw new ApiError(400, `The discount type for ${label} must be "fixed" or "percentage".`);
  }
  if (type === 'percentage' && v > 100) {
    throw new ApiError(400, `The percentage discount for ${label} must be between 0 and 100.`);
  }
  if (type === 'fixed' && v > base) {
    throw new ApiError(400, `The discount for ${label} (${v.toFixed(2)}) cannot be more than its unit price (${base.toFixed(2)}).`);
  }

  const off = type === 'percentage' ? (base * v) / 100 : v;
  return { net: round2(base - off), type, value: v };
}

// Same maths, but never throws: bad input is treated as "no discount" and the
// result is clamped at zero. For estimates and warnings, which must not fail.
function netUnitPriceLenient(unitPrice, type, value) {
  try {
    return netUnitPrice(unitPrice, type, value).net;
  } catch {
    return round2(unitPrice);
  }
}

// Cleans a line discount coming from a request body. Returns {} when there is
// no real discount, so nothing extra is stored on the item.
function cleanLineDiscount(item) {
  const v = Number(item.line_discount_value);
  if (!Number.isFinite(v) || v <= 0) return {};
  const type = item.line_discount_type === 'percentage' ? 'percentage' : 'fixed';
  return { line_discount_type: type, line_discount_value: v };
}

// "10% off" or "260.00 off" for a stored line discount; '' when there is none.
function describeLineDiscount(type, value) {
  const v = Number(value);
  if (!type || !Number.isFinite(v) || v <= 0) return '';
  return type === 'percentage' ? `${v}% off` : `${v.toFixed(2)} off`;
}

module.exports = { netUnitPrice, netUnitPriceLenient, cleanLineDiscount, describeLineDiscount };
