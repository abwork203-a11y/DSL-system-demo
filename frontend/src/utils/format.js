// One date format for the whole app: "27 Nov 2026" / "27 Nov 2026, 12:02 pm".
// Month names are fixed on purpose. Browsers disagree on short names
// (en-GB gives "Sept" for September) and on numeric order (11/27 vs 27/11).

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function toDate(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatDate(value) {
  const d = toDate(value);
  if (!d) return '—';
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function formatDateTime(value) {
  const d = toDate(value);
  if (!d) return '—';
  const h = d.getHours();
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${formatDate(d)}, ${h % 12 || 12}:${mm} ${h < 12 ? 'am' : 'pm'}`;
}
