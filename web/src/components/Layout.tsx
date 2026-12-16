import { Suspense, useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useIsFetching } from '@tanstack/react-query';
import { Search } from './Search';
import { PageLoading } from './States';
import { useAuth, useLogout, useMeta } from '../lib/api';
import { fmtAgo } from '../lib/format';

const NAV = [
  { to: '/', label: 'World', short: 'World', end: true, icon: <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 0c2.5 2.6 3.6 5.6 3.6 9s-1.1 6.4-3.6 9m0-18c-2.5 2.6-3.6 5.6-3.6 9s1.1 6.4 3.6 9M3.5 9h17M3.5 15h17" /> },
  { to: '/polls', label: 'Latest polls', short: 'Polls', end: false, icon: <path d="M4 20V10m5.3 10V4m5.4 16v-7M20 20V8" /> },
  { to: '/vote', label: 'Vote', short: 'Vote', end: false, icon: <path d="M4 13h16v7H4zM8.5 13 6.8 9.6l7.6-5 3.1 5.2L13 13m-5 3.5h8" /> },
  { to: '/about', label: 'Data', short: 'Data', end: false, icon: <path d="M12 4c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3Zm8 3v10c0 1.7-3.6 3-8 3s-8-1.3-8-3V7m16 5c0 1.7-3.6 3-8 3s-8-1.3-8-3" /> },
];

const Icon = ({ children, size = 22 }: { children: React.ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{children}</svg>
);

/**
 * Fetch the chunks a visitor is most likely to need next, once the first page has fully loaded and
 * the browser is idle, so it never competes with the page's own requests. Skipped on data-saver.
 */
function usePrefetchPages() {
  useEffect(() => {
    if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
    let timer = 0, idleId = 0;
    const run = () => {
      void import('../pages/Country');
      void import('../pages/CountryPolls');
      void import('../pages/Party');
    };
    const schedule = () => {
      timer = window.setTimeout(() => {
        idleId = window.requestIdleCallback ? window.requestIdleCallback(run, { timeout: 5000 }) : (run(), 0);
      }, 2500);
    };
    if (document.readyState === 'complete') schedule();
    else window.addEventListener('load', schedule, { once: true });
    return () => { window.removeEventListener('load', schedule); clearTimeout(timer); if (idleId) window.cancelIdleCallback?.(idleId); };
  }, []);
}

export function Layout() {
  const fetching = useIsFetching();
  const meta = useMeta();
  const { pathname } = useLocation();
  const [searching, setSearching] = useState(false);
  usePrefetchPages();
  useEffect(() => setSearching(false), [pathname]);

  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <header className={`site-header${searching ? ' is-searching' : ''}`}>
        <div className="site-header__inner">
          <Link to="/" className="wordmark" aria-label="Geopolitics home">
            <span className="wordmark__tick" aria-hidden />
            <span className="wordmark__name">Geopolitics</span>
          </Link>
          <nav className="nav" aria-label="Main">
            {NAV.map((n) => <NavLink key={n.to} to={n.to} end={n.end}>{n.label}</NavLink>)}
          </nav>
          <Search autoFocus={searching} onClose={() => setSearching(false)} />
          <button type="button" className="icon-btn search-toggle" aria-label="Search countries and parties" aria-expanded={searching} onClick={() => setSearching(true)}>
            <Icon><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></Icon>
          </button>
          <button type="button" className="btn-link search-cancel" onClick={() => setSearching(false)}>Cancel</button>
          <Account />
        </div>
        <div className={`loading-bar${fetching ? ' is-active' : ''}`} aria-hidden />
      </header>
      <main id="main" tabIndex={-1}>
        <Suspense fallback={<PageLoading />}>
          <Outlet />
        </Suspense>
      </main>
      <footer className="site-footer">
        <div className="site-footer__inner">
          <p>
            Polls are parsed from Wikipedia&rsquo;s &ldquo;Opinion polling for…&rdquo; articles; historical results, parties and
            cabinets come from ParlGov (both CC BY-SA). Regional results come from EU-NED (CC0), region boundaries from GISCO
            (&copy; EuroGeographics), and party and country facts from Wikidata (CC0). Figures can contain parsing errors, so check the linked sources before relying on them.
          </p>
          <p>
            {meta.data ? <>Polls refreshed {fmtAgo(meta.data.pollsImportedAt)}. </> : null}
            <Link to="/about">About the data</Link>
          </p>
        </div>
      </footer>
      <nav className="tabbar" aria-label="Main">
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className="tabbar__item">
            <Icon>{n.icon}</Icon>
            <span>{n.short}</span>
          </NavLink>
        ))}
      </nav>
    </>
  );
}

/** Sign-in link for guests; username and sign-out for registered users. */
function Account() {
  const auth = useAuth();
  const logout = useLogout();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const user = auth.data?.user;
  if (!auth.data) return <div className="account" aria-hidden />;
  if (!user) {
    const next = pathname === '/login' || pathname === '/register' ? '/vote' : pathname;
    return (
      <div className="account">
        <Link to={`/login?next=${encodeURIComponent(next)}`} className="btn btn--ghost btn--sm">Sign in</Link>
      </div>
    );
  }
  return (
    <div className="account">
      <Link to="/vote" className="account__user" title="Your vote">
        <span className="account__avatar" aria-hidden>{user.username[0]?.toUpperCase()}</span>
        <span className="account__name">{user.username}</span>
      </Link>
      <button type="button" className="btn-link" disabled={logout.isPending} onClick={() => logout.mutate(undefined, { onSuccess: () => navigate('/') })}>
        Sign out
      </button>
    </div>
  );
}
