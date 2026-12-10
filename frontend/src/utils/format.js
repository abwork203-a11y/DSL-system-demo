// One date format for the whole app: "27 Nov 2026" / "27 Nov 2026, 12:02 pm".
// The locale is fixed on purpose — with `undefined`, each browser picked its
// own style, which is why Orders showed 11/27/2026 and the dashboard Nov 27, 2026.

const DATE = { day: 'numeric', month: 'short', year: 'numeric' };

export function formatDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', DATE);
}

export function formatDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', { ...DATE, hour: 'numeric', minute: '2-digit', hour12: true });
}
