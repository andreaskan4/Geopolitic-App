import { StrictMode, lazy, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './styles.css';
import { Layout } from './components/Layout';
import { Home } from './pages/Home';

// The home page is in the entry bundle; every other page is its own chunk, fetched on first visit
// (and prefetched once the browser is idle, see Layout).
const page = <K extends string>(load: () => Promise<Record<K, React.ComponentType<any>>>, name: K) =>
  lazy(() => load().then((m) => ({ default: m[name] })));
// Opening a country lands on its Polls tab: fetch that tab's code alongside the page shell rather than after it.
const CountryLayout = page(() => {
  if (/^\/c\/[^/]+\/?$/.test(location.pathname)) void import('./pages/CountryPolls');
  return import('./pages/Country');
}, 'CountryLayout');
const CountryPolls = page(() => import('./pages/CountryPolls'), 'CountryPolls');
const CountryElections = page(() => import('./pages/CountryElections'), 'CountryElections');
const CountryParties = page(() => import('./pages/CountryElections'), 'CountryParties');
const Election = page(() => import('./pages/Election'), 'Election');
const Party = page(() => import('./pages/Party'), 'Party');
const PartyOverview = page(() => import('./pages/Party'), 'PartyOverview');
const PartyProfile = page(() => import('./pages/PartyProfile'), 'PartyProfile');
const PartyMembers = page(() => import('./pages/PartyMembers'), 'PartyMembers');
const CountrySystem = page(() => import('./pages/CountrySystem'), 'CountrySystem');
const CountryRegions = page(() => import('./pages/CountryRegions'), 'CountryRegions');
const Region = page(() => import('./pages/Region'), 'Region');
const LatestPollsPage = page(() => import('./pages/Misc'), 'LatestPollsPage');
const About = page(() => import('./pages/Misc'), 'About');
const NotFound = page(() => import('./pages/Misc'), 'NotFound');
const AuthPage = page(() => import('./pages/Auth'), 'AuthPage');
const VotePage = page(() => import('./pages/Vote'), 'VotePage');
const CountryCommunity = page(() => import('./pages/Vote'), 'CountryCommunity');

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: (n, err) => n < 2 && !(err && 'status' in err && (err as { status: number }).status === 404), refetchOnWindowFocus: false } },
});

/** Section root, e.g. /c/DEU for every tab of Germany's page. */
const sectionOf = (path: string) => path.split('/').slice(0, 3).join('/');

function ScrollToTop() {
  const { pathname } = useLocation();
  const prev = useRef(pathname);
  useEffect(() => {
    // From the first in-app navigation on, pages animate in (see .first-load in styles.css).
    if (prev.current !== pathname) document.documentElement.classList.remove('first-load');
    const isTab = (p: string) => /^\/(c|party)\/[^/]+(\/[^/]+)?\/?$/.test(p);
    const sameSection = isTab(pathname) && isTab(prev.current) && sectionOf(prev.current) === sectionOf(pathname);
    prev.current = pathname;
    if (!sameSection) { window.scrollTo(0, 0); return; }
    // Switching tabs: keep the reader's place, but if they had scrolled past the tab bar, bring the
    // new tab's content to the top instead of leaving them halfway down it.
    // The tab bar is sticky, so measure where it sits in the flow from the element above it.
    const above = document.querySelector<HTMLElement>('.tabs')?.previousElementSibling;
    if (!above) return;
    const header = document.querySelector<HTMLElement>('.site-header')?.offsetHeight ?? 0;
    const top = above.getBoundingClientRect().bottom + window.scrollY - header;
    if (window.scrollY > top) window.scrollTo(0, top);
  }, [pathname]);
  return null;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ScrollToTop />
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Home />} />
            <Route path="polls" element={<LatestPollsPage />} />
            <Route path="about" element={<About />} />
            <Route path="vote" element={<VotePage />} />
            <Route path="login" element={<AuthPage mode="login" key="login" />} />
            <Route path="register" element={<AuthPage mode="register" key="register" />} />
            <Route path="c/:iso3" element={<CountryLayout />}>
              <Route index element={<CountryPolls />} />
              <Route path="elections" element={<CountryElections />} />
              <Route path="parties" element={<CountryParties />} />
              <Route path="regions" element={<CountryRegions />} />
              <Route path="system" element={<CountrySystem />} />
              <Route path="community" element={<CountryCommunity />} />
            </Route>
            <Route path="c/:iso3/regions/:code" element={<Region />} />
            <Route path="election/:id" element={<Election />} />
            <Route path="party/:id" element={<Party />}>
              <Route index element={<PartyOverview />} />
              <Route path="profile" element={<PartyProfile />} />
              <Route path="members" element={<PartyMembers />} />
            </Route>
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
