import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import LineDiscountInput from './LineDiscountInput';
import { lineUnitPrice } from '../utils/lineDiscount';

const money = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Turns a stored order payload into editable form state, and back again.
export function draftFromPayload(p = {}) {
  return {
    items: (p.items || []).map((i) => ({
      product_id: i.product_id,
      quantity: Number(i.quantity),
      price_override_id: i.price_override_id,
      line_discount_type: i.line_discount_type || 'percentage',
      line_discount_value: i.line_discount_value ?? '',
    })),
    discount: p.discount ?? 0,
    discount_type: p.discount_type || 'fixed',
    freight_cost: p.freight_cost ?? 0,
    payment_term: p.payment_term || 'cash',
    amount_paid: p.amount_paid ?? 0,
    payment_status: p.payment_status,
    notes: p.notes ?? null,
  };
}

export function payloadFromDraft(d) {
  return {
    items: d.items.map((i) => {
      const v = Number(i.line_discount_value);
      return {
        product_id: i.product_id,
        quantity: Number(i.quantity),
        ...(i.price_override_id ? { price_override_id: i.price_override_id } : {}),
        ...(v > 0 ? { line_discount_type: i.line_discount_type || 'percentage', line_discount_value: v } : {}),
      };
    }),
    discount: Number(d.discount || 0),
    discount_type: d.discount_type,
    freight_cost: Number(d.freight_cost || 0),
    payment_term: d.payment_term,
    amount_paid: Number(d.amount_paid || 0),
    payment_status: d.payment_status,
    notes: d.notes,
  };
}

// Admin's editor for a rep's order request: quantities, item discounts, products,
// order discount, freight and payment. The server re-checks everything on send.
export default function RequestOrderEditor({ draft, setDraft, productsList, productPrice, overridePrices }) {
  const [adding, setAdding] = useState('');

  const nameOf = (id) => productsList.find((p) => p.id === id)?.name || `Product #${id}`;
  const basePrice = (i) =>
    (i.price_override_id && overridePrices?.get(i.price_override_id)) ?? (productPrice.get(i.product_id) || 0);

  const patchItem = (productId, patch) =>
    setDraft((d) => ({ ...d, items: d.items.map((i) => (i.product_id === productId ? { ...i, ...patch } : i)) }));
  const removeItem = (productId) =>
    setDraft((d) => ({ ...d, items: d.items.filter((i) => i.product_id !== productId) }));
  const set = (k) => (e) => setDraft((d) => ({ ...d, [k]: e.target.value }));

  const addProduct = () => {
    const id = Number(adding);
    if (!id || draft.items.some((i) => i.product_id === id)) return;
    setDraft((d) => ({
      ...d,
      items: [...d.items, { product_id: id, quantity: 1, line_discount_type: 'percentage', line_discount_value: '' }],
    }));
    setAdding('');
  };

  const subtotal = useMemo(
    () => draft.items.reduce(
      (sum, i) => sum + lineUnitPrice({ price: basePrice(i), ...i }) * Number(i.quantity || 0), 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [draft.items, productPrice, overridePrices]
  );
  const discountAmount = draft.discount_type === 'percentage'
    ? subtotal * (Number(draft.discount || 0) / 100)
    : Number(draft.discount || 0);
  const total = Math.max(0, subtotal - discountAmount + Number(draft.freight_cost || 0));

  const addable = productsList.filter((p) => !draft.items.some((i) => i.product_id === p.id));

  return (
    <div className="request-editor">
      <div className="table-wrap" style={{ marginBottom: 12 }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>Product</th>
              <th className="num">Price</th>
              <th>Discount per unit</th>
              <th className="num">Qty</th>
              <th className="num">Amount</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {draft.items.map((i) => {
              const row = { ...i, name: nameOf(i.product_id), price: basePrice(i) };
              return (
                <tr key={i.product_id}>
                  <td data-label="Product">{row.name}</td>
                  <td className="num" data-label="Price">{money(row.price)}</td>
                  <td data-label="Discount per unit">
                    <LineDiscountInput item={row} onChange={(patch) => patchItem(i.product_id, patch)} />
                  </td>
                  <td className="num" data-label="Qty">
                    <input
                      type="number"
                      min="1"
                      className="qty-input"
                      aria-label={`Quantity for ${row.name}`}
                      value={i.quantity}
                      onChange={(e) => patchItem(i.product_id, { quantity: e.target.value })}
                    />
                  </td>
                  <td className="num" data-label="Amount">{money(lineUnitPrice(row) * Number(i.quantity || 0))}</td>
                  <td>
                    {draft.items.length > 1 && (
                      <button type="button" className="btn-ghost" aria-label={`Remove ${row.name}`} onClick={() => removeItem(i.product_id)}>
                        <X size={14} />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="field-row" style={{ alignItems: 'flex-end' }}>
        <div className="field">
          <label htmlFor="re-add">Add a product</label>
          <select id="re-add" value={adding} onChange={(e) => setAdding(e.target.value)}>
            <option value="">Select a product</option>
            {addable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div className="field">
          <button type="button" className="btn btn-secondary" disabled={!adding} onClick={addProduct}>Add</button>
        </div>
      </div>

      <div className="field-row">
        <div className="field">
          <label htmlFor="re-dtype">Order discount type</label>
          <select id="re-dtype" value={draft.discount_type} onChange={set('discount_type')}>
            <option value="fixed">Fixed amount</option>
            <option value="percentage">Percentage</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="re-discount">{draft.discount_type === 'percentage' ? 'Order discount (%)' : 'Order discount'}</label>
          <input id="re-discount" type="number" min="0" step="0.01" value={draft.discount} onChange={set('discount')} />
        </div>
      </div>

      <div className="field-row">
        <div className="field">
          <label htmlFor="re-freight">Freight</label>
          <input id="re-freight" type="number" min="0" step="0.01" value={draft.freight_cost} onChange={set('freight_cost')} />
        </div>
        <div className="field">
          <label htmlFor="re-term">Payment term</label>
          <select id="re-term" value={draft.payment_term} onChange={set('payment_term')}>
            <option value="cash">Cash</option>
            <option value="credit">Credit</option>
          </select>
        </div>
      </div>

      <div className="field">
        <label htmlFor="re-paid">Amount paid now</label>
        <input id="re-paid" type="number" min="0" step="0.01" value={draft.amount_paid} onChange={set('amount_paid')} />
      </div>

      <div className="request-form-total">
        <span>Estimated total</span>
        <strong className="num">{money(total)}</strong>
      </div>
    </div>
  );
}
