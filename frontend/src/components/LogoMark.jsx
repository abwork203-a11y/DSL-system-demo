// The LedgerOne mark: a rounded square with three bars (from logo.png).
// Colors come from CSS variables so one component serves every place the
// shape is reused (sidebar, hero card, empty states) — see brand.css.
//   --mark-bg  square fill   (default: the theme's brand color)
//   --mark-fg  bar fill      (default: white)
export default function LogoMark({ size = 28, className = '', ...rest }) {
  return (
    <svg
      className={`logo-mark ${className}`.trim()}
      width={size}
      height={size}
      viewBox="0 0 144 144"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      <rect className="logo-mark-bg" width="144" height="144" rx="34" />
      <rect className="logo-mark-bar" x="30" y="76" width="20" height="40" rx="6" />
      <rect className="logo-mark-bar" x="66" y="48" width="20" height="68" rx="6" />
      <rect className="logo-mark-bar" x="102" y="64" width="20" height="52" rx="6" />
    </svg>
  );
}
