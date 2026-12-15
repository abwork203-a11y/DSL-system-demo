const TONES = {
  paid: 'green',
  active: 'green',
  completed: 'green',
  credit: 'green',
  partial: 'amber',
  pending: 'amber',
  current: 'amber',
  debit: 'amber',
  unpaid: 'red',
  inactive: 'red',
  cancelled: 'red',
  approved: 'green',
  rejected: 'red',
  awaiting_rep: 'amber',
  declined: 'red',
};

export default function StatusBadge({ value }) {
  const tone = TONES[value] || 'neutral';
  return <span className={`badge badge-${tone}`}>{String(value).replace(/_/g, ' ')}</span>;
}
