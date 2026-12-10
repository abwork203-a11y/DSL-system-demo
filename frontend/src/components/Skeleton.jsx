// Placeholders that mirror the real layouts, including the small-screen
// versions: tables become pill cards at <=640px (see .list-cards in ui.css),
// so the skeleton swaps the same way (see brand.css, "Skeletons").

// Rows for wide screens, pill-card placeholders for narrow ones.
// Pass `cards={false}` for a table that has no card version.
export function TableSkeleton({ columns = 4, rows = 5, cards = true }) {
  return (
    <div>
      <div className="skeleton-table">
        {Array.from({ length: rows }).map((_, r) => (
          <div className="skeleton-row" key={r}>
            {Array.from({ length: columns }).map((__, c) => (
              <div
                key={c}
                className="skeleton skeleton-text"
                style={{ maxWidth: c === 0 ? '40%' : '100%', opacity: 1 - r * 0.08 }}
              />
            ))}
          </div>
        ))}
      </div>

      {cards && (
        <div className="skeleton-cards">
          {Array.from({ length: Math.min(rows, 4) }).map((_, r) => (
            <div className="skeleton-pill" key={r} style={{ opacity: 1 - r * 0.12 }}>
              <div className="skeleton-pill-left">
                <div className="skeleton skeleton-text" style={{ width: '70%', flex: 'none' }} />
                <div className="skeleton skeleton-text" style={{ width: '50%', flex: 'none', height: 11 }} />
                <div className="skeleton skeleton-text" style={{ width: '35%', flex: 'none', height: 11 }} />
              </div>
              <div className="skeleton-pill-divider" />
              <div className="skeleton-pill-right">
                <div className="skeleton skeleton-text" style={{ flex: 'none' }} />
                <div className="skeleton skeleton-text" style={{ flex: 'none' }} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// A row of stat-card placeholders. `className` lets a page reuse its own grid
// (e.g. "dashboard-stat-grid") so columns match the real cards; `note` adds
// the small line under the value that those cards have.
export function StatSkeleton({ count = 4, className = '', note = false }) {
  return (
    <div className={`stat-grid ${className}`.trim()}>
      {Array.from({ length: count }).map((_, i) => (
        <div className="stat-card" key={i}>
          <div className="skeleton skeleton-text" style={{ width: '55%', height: 12, flex: 'none', marginBottom: 12 }} />
          <div className="skeleton skeleton-stat" />
          {note && <div className="skeleton skeleton-text" style={{ width: '70%', height: 11, flex: 'none', marginTop: 12 }} />}
        </div>
      ))}
    </div>
  );
}

// A single block the size of a chart.
export function ChartSkeleton({ height = 280 }) {
  return <div className="skeleton skeleton-chart" style={{ height }} />;
}
