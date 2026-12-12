// Full-screen centered spinner, shown while the app works out whether you
// are signed in (before the login page or the dashboard can render).
export default function PageLoader({ label = 'Loading' }) {
  return (
    <div className="page-loader" role="status" aria-live="polite">
      <div className="page-loader-spinner" />
      <span className="sr-only">{label}</span>
    </div>
  );
}
