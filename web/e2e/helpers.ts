import { test as base, expect, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';

export { expect };

export interface Ids { iso3: string; partyId: number; electionId: number; regionCode: string }

let cached: Promise<Ids> | null = null;
/** Real ids from the test database: Germany has polls, elections, regions and party profiles. */
export function discoverIds(request: APIRequestContext): Promise<Ids> {
  cached ??= (async () => {
    const deu = await (await request.get('/api/countries/DEU')).json();
    const regions = await (await request.get('/api/countries/DEU/regions')).json();
    return {
      iso3: 'DEU',
      partyId: deu.average.values[0].partyId,
      electionId: deu.lastElection.id,
      regionCode: regions.regions[0].code,
    };
  })();
  return cached;
}

export const isPhone = (info: TestInfo) => /^(phone|vitals-phone)/.test(info.project.name);
export const isTouch = (info: TestInfo) => /^(phone|tablet)-/.test(info.project.name);

/**
 * Every test fails on uncaught exceptions, console errors and failed requests, so a page that
 * renders but logs an error in one engine is caught.
 */
export const test = base.extend<{ problems: string[] }>({
  problems: [async ({ page }, use) => {
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      const text = m.text();
      // The browser's own report of a response we already check below, and expected 404 probes.
      if (/Failed to load resource|status of 404/.test(text)) return;
      problems.push(`console.error: ${text}`);
    });
    page.on('requestfailed', (r) => {
      const err = r.failure()?.errorText ?? '';
      // Navigations and aborted fetches (React Query cancelling on route change) are not failures.
      if (/ABORTED|cancelled|NS_BINDING_ABORTED|Load request cancelled/i.test(err)) return;
      problems.push(`requestfailed: ${r.url()} ${err}`);
    });
    page.on('response', (r) => {
      if (r.status() >= 500) problems.push(`HTTP ${r.status()}: ${r.url()}`);
    });
    await use(problems);
    expect(problems, 'console errors, page errors or failed requests').toEqual([]);
  }, { auto: true }],
});

/** Wait until route data has loaded: no loading bar and no "Loading…" placeholders. */
export async function settle(page: Page) {
  await page.waitForLoadState('networkidle');
  await expect(page.locator('[role="status"]').filter({ hasText: /Loading/ })).toHaveCount(0);
}

/** Widest element that sticks out past the viewport, ignoring content inside scroll containers. */
export async function horizontalOverflow(page: Page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const pageWidth = document.documentElement.scrollWidth;
    if (pageWidth <= vw + 1) return null;
    const offenders: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
      const r = el.getBoundingClientRect();
      if (r.right <= vw + 1 || r.width === 0) continue;
      let p = el.parentElement, clipped = false;
      while (p && p !== document.body) {
        const o = getComputedStyle(p).overflowX;
        if (o !== 'visible') { clipped = true; break; }
        p = p.parentElement;
      }
      if (!clipped) offenders.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')} right=${Math.round(r.right)}`);
    }
    return { vw, pageWidth, offenders: offenders.slice(0, 8) };
  });
}
