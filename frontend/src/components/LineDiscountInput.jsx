import { isLineDiscountValid } from '../utils/lineDiscount';

// Discount for one product line: a unit (% or an amount off each unit) and a value.
// `item` needs { name, price, line_discount_type, line_discount_value }.
export default function LineDiscountInput({ item, onChange }) {
  const type = item.line_discount_type || 'percentage';
  const invalid = !isLineDiscountValid(item);
  return (
    <div className="line-discount">
      <select
        aria-label={`Discount type for ${item.name}`}
        value={type}
        onChange={(e) => onChange({ line_discount_type: e.target.value })}
      >
        <option value="percentage">%</option>
        <option value="fixed">PKR</option>
      </select>
      <input
        type="number"
        min="0"
        step="0.01"
        placeholder="0"
        className={invalid ? 'input-error' : undefined}
        aria-label={`Discount per unit for ${item.name}`}
        aria-invalid={invalid}
        value={item.line_discount_value ?? ''}
        onChange={(e) => onChange({ line_discount_value: e.target.value })}
      />
    </div>
  );
}
