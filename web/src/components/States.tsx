import { useDeferredValue } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../lib/api';

/**
 * Placeholder while data loads. It stays invisible for the first 250 ms (see .state--loading), so a
 * quick response swaps straight to the content instead of flashing a skeleton.
 */
export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="state state--loading" role="status" aria-live="polite">
      <p className="visually-hidden">{label}…</p>
      <div className="skeleton" aria-hidden>
        <span className="skeleton__line" style={{ width: '42%' }} />
        <span className="skeleton__line" style={{ width: '88%' }} />
        <span className="skeleton__line" style={{ width: '64%' }} />
        <span className="skeleton__block" />
      </div>
    </div>
  );
}

/**
 * Full-page placeholder. Being its own component type also means React replaces it with a fresh
 * page element when data arrives, so the page's entrance animation runs then.
 */
export function PageLoading({ label }: { label?: string }) {
  return <div className="page page--loading"><Loading label={label} /></div>;
}

export function ErrorState({ error, what = 'this page' }: { error: unknown; what?: string }) {
  if (error instanceof ApiError && error.status === 404) {
    return (
      <div className="state">
        <h2>We don&rsquo;t have {what}</h2>
        <p>It may not be covered by the data sources yet. <Link to="/">Go back to the world map</Link>.</p>
      </div>
    );
  }
  const msg = error instanceof Error ? error.message : String(error);
  return (
    <div className="state" role="alert">
      <h2>{what[0]?.toUpperCase() + what.slice(1)} didn&rsquo;t load</h2>
      <p>The API returned: {msg}. Check that the server is running (<code>npm run dev</code>) and that you&rsquo;ve run <code>npm run ingest</code>, then reload.</p>
    </div>
  );
}

/**
 * Renders `children` one step after the rest of the page, in a background (interruptible) render.
 * For below-the-fold content: the first paint isn't held up by it, and building it doesn't block taps.
 */
export function Deferred({ children, fallback = null }: { children: React.ReactNode; fallback?: React.ReactNode }) {
  const ready = useDeferredValue(true, false);
  return <>{ready ? children : fallback}</>;
}
