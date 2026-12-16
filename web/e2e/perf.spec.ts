import type { Page } from '@playwright/test';
import { test, expect, discoverIds, settle, isPhone } from './helpers';

// Delivery, page weight and responsiveness budgets, checked in every browser. Load-time web vitals
// are in vitals.spec.ts. Interaction latency uses the INP "good" threshold.
const BUDGET = {
  interactionMs: 200,
  /** Compressed JavaScript fetched before the home page is usable (excluding the lazily loaded map). */
  homeJsKb: 170,
  /** Everything transferred for the home page, map and fonts included, on a phone. */
  homeTotalKbPhone: 600,
};

async function interactionDelay(page: Page, act: () => Promise<void>) {
  // Time from input to the next painted frame, the way INP measures it.
  await page.evaluate(() => {
    const w = window as unknown as { __t?: number; __done?: Promise<number> };
    w.__done = new Promise((resolve) => {
      const onInput = () => {
        w.__t = performance.now();
        requestAnimationFrame(() => setTimeout(() => resolve(performance.now() - w.__t!), 0));
      };
      window.addEventListener('pointerdown', onInput, { once: true, capture: true });
    });
  });
  await act();
  return page.evaluate(() => (window as unknown as { __done: Promise<number> }).__done);
}

test.describe('delivery', () => {
  test('static assets are compressed and cached for good, the HTML is revalidated', async ({ request }) => {
    const html = await request.get('/', { headers: { 'accept-encoding': 'br, gzip' } });
    expect(html.headers()['cache-control']).toMatch(/no-cache/);
    const script = (await html.text()).match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
    expect(script, 'entry script in index.html').toBeTruthy();
    const js = await request.get(script!, { headers: { 'accept-encoding': 'br, gzip' } });
    expect(js.headers()['content-encoding']).toMatch(/br|gzip/);
    expect(js.headers()['cache-control']).toMatch(/immutable/);
    expect(js.headers()['cache-control']).toMatch(/max-age=31536000/);
  });

  test('API responses are compressed', async ({ request }) => {
    const res = await request.get('/api/countries', { headers: { 'accept-encoding': 'br, gzip' } });
    expect(res.ok()).toBeTruthy();
    expect(res.headers()['content-encoding']).toMatch(/br|gzip/);
  });
});

test('home page ships a small first load', async ({ page }, info) => {
  const sizes: { url: string; type: string; bytes: number }[] = [];
  page.on('requestfinished', async (req) => {
    const s = await req.sizes().catch(() => null);
    if (s) sizes.push({ url: req.url(), type: req.resourceType(), bytes: s.responseBodySize + s.responseHeadersSize });
  });
  await page.goto('/');
  await expect(page.locator('.map-country--data').first()).toBeAttached({ timeout: 20_000 });
  await settle(page);
  const kb = (list: typeof sizes) => Math.round(list.reduce((a, s) => a + s.bytes, 0) / 1024);
  const js = sizes.filter((s) => s.type === 'script' && !/countries-\d+m/.test(s.url));
  info.annotations.push({ type: 'home JS (kB)', description: String(kb(js)) }, { type: 'home total (kB)', description: String(kb(sizes)) });
  expect(kb(js), 'compressed JS before the map').toBeLessThanOrEqual(BUDGET.homeJsKb);
  if (isPhone(info)) expect(kb(sizes), 'total transfer on a phone').toBeLessThanOrEqual(BUDGET.homeTotalKbPhone);
});

test('interactions repaint quickly', async ({ page, request }, info) => {
  const ids = await discoverIds(request);
  await page.goto(`/c/${ids.iso3}`);
  await settle(page);
  const results: Record<string, number> = {};
  for (const label of ['1 year', '3 months', 'Whole cycle']) {
    const button = page.getByRole('group', { name: 'Time range' }).getByRole('button', { name: label });
    results[`range ${label}`] = await interactionDelay(page, () => (info.project.use.hasTouch ? button.tap() : button.click()));
  }
  const legend = page.getByRole('group', { name: 'Show or hide parties' }).getByRole('button').first();
  results['legend toggle'] = await interactionDelay(page, () => (info.project.use.hasTouch ? legend.tap() : legend.click()));
  info.annotations.push({ type: 'interaction (ms)', description: JSON.stringify(Object.fromEntries(Object.entries(results).map(([k, v]) => [k, Math.round(v)]))) });
  for (const [k, v] of Object.entries(results)) expect(v, `${k} (ms)`).toBeLessThanOrEqual(BUDGET.interactionMs);
});
