"use client";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return <main className="auth-wrap"><section className="panel auth-card">
    <h1>Unable to load Leave Tracker</h1><p className="muted">Try again or contact your administrator if the problem continues.</p>
    <button className="button primary" onClick={reset}>Try again</button>
  </section></main>;
}
