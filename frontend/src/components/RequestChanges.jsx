import { lineDiscountLabel } from '../utils/lineDiscount';

const money = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const orderDiscountText = (type, value) => {
  const v = Number(value || 0);
  if (v === 0) return 'none';
  return type === 'percentage' ? `${v}%` : money(v);
};

// Plain-language list of what the admin changed between the rep's original
// order request and the version being sent back.
export function diffOrderPayload(original, revised, productName) {
  if (!original || !revised) return [];
  const nameOf = (id) => productName.get(id) || `Product #${id}`;
  const lines = [];

  const before = new Map((original.items || []).map((i) => [i.product_id, i]));
  const after = new Map((revised.items || []).map((i) => [i.product_id, i]));

  for (const [id, item] of before) {
    if (!after.has(id)) lines.push(`Removed ${nameOf(id)} (quantity ${Number(item.quantity)}).`);
  }
  for (const [id, item] of after) {
    const was = before.get(id);
    if (!was) {
      lines.push(`Added ${nameOf(id)}, quantity ${Number(item.quantity)}.`);
      continue;
    }
    if (Number(was.quantity) !== Number(item.quantity)) {
      lines.push(`${nameOf(id)}: quantity changed from ${Number(was.quantity)} to ${Number(item.quantity)}.`);
    }
    const a = lineDiscountLabel(was.line_discount_type, was.line_discount_value) || 'none';
    const b = lineDiscountLabel(item.line_discount_type, item.line_discount_value) || 'none';
    if (a !== b) lines.push(`${nameOf(id)}: item discount changed from ${a} to ${b}.`);
  }

  const dA = orderDiscountText(original.discount_type, original.discount);
  const dB = orderDiscountText(revised.discount_type, revised.discount);
  if (dA !== dB) lines.push(`Order discount changed from ${dA} to ${dB}.`);

  if (Number(original.freight_cost || 0) !== Number(revised.freight_cost || 0)) {
    lines.push(`Freight changed from ${money(original.freight_cost)} to ${money(revised.freight_cost)}.`);
  }
  if (original.payment_term !== revised.payment_term) {
    lines.push(`Payment term changed from ${original.payment_term} to ${revised.payment_term}.`);
  }
  if (Number(original.amount_paid || 0) !== Number(revised.amount_paid || 0)) {
    lines.push(`Amount paid now changed from ${money(original.amount_paid)} to ${money(revised.amount_paid)}.`);
  }
  return lines;
}

export default function RequestChanges({ request, productName }) {
  if (request.type !== 'order' || !request.original_payload) return null;
  const lines = diffOrderPayload(request.original_payload, request.payload, productName);
  return (
    <div className="request-changes">
      <strong>What the admin changed</strong>
      {lines.length === 0 ? (
        <p>No changes to the items or amounts.</p>
      ) : (
        <ul>
          {lines.map((line) => <li key={line}>{line}</li>)}
        </ul>
      )}
    </div>
  );
}
