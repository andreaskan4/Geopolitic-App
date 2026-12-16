import { Suspense, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Outlet, useLocation } from 'react-router';
import { Loading } from './States';

/**
 * Section tabs (country and party pages). On narrow screens the row scrolls sideways, so the
 * active tab is kept in view, centred where possible.
 */
export function Tabs({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  useLayoutEffect(() => {
    const nav = ref.current;
    const active = nav?.querySelector<HTMLElement>('a.active');
    if (!nav || !active || nav.scrollWidth <= nav.clientWidth) return;
    const left = active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    nav.scrollTo({ left, behavior: reduce ? 'auto' : 'smooth' });
  }, [pathname]);
  return <nav className="tabs" aria-label={label} ref={ref}>{children}</nav>;
}

/** The selected tab's content: loads its code on demand and fades in when the tab changes. */
export function TabPanel<T>({ context }: { context: T }) {
  const { pathname } = useLocation();
  return (
    <Suspense fallback={<Loading />}>
      <div className="tab-panel" key={pathname}>
        <Outlet context={context} />
      </div>
    </Suspense>
  );
}
