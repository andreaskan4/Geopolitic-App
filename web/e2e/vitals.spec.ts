import type { Browser, PlaywrightTestOptions } from '@playwright/test';
import { test, expect, discoverIds, isPhone } from './helpers';

// Core Web Vitals under Lighthouse's throttling. These run in their own projects (see
// playwright.config.ts) after every other test has finished, one page at a time, because CPU
// contention from parallel tests skews timings measured on a 4x-slowed CPU.
const BUDGET = { lcpMs: 2500, cls: 0.1, tbtMs: 300 };

// Lighthouse's two throttling profiles: a mid-range phone on 4G, and a desktop on a fast connection.
const PROFILES = {
  phone: { latency: 150, down: 1.6 * 1024 * 1024 / 8, up: 750 * 1024 / 8, cpu: 4 },
  desktop: { latency: 40, down: 10 * 1024 * 1024 / 8, up: 10 * 1024 * 1024 / 8, cpu: 1 },
};
const RUNS = 3;

interface Vitals { fcp: number; lcp: number; cls: number; tbt: number }

/** One cold load of `url` in a fresh context under `profile`, returning its web vitals. */
async function measure(browser: Browser, use: PlaywrightTestOptions, baseURL: string, url: string, profile: typeof PROFILES.phone): Promise<Vitals> {
  const context = await browser.newContext({ viewport: use.viewport, deviceScaleFactor: use.deviceScaleFactor, isMobile: use.isMobile, hasTouch: use.hasTouch, userAgent: use.userAgent, baseURL });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: profile.latency, downloadThroughput: profile.down, uploadThroughput: profile.up });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu });
  await page.addInitScript(() => {
    const v = { lcp: 0, cls: 0, tbt: 0, fcp: 0 };
    const tasks: { start: number; end: number }[] = [];
    (window as unknown as { __vitals: typeof v }).__vitals = v;
    // Total Blocking Time as Lighthouse defines it: for each long task after First Contentful
    // Paint, the part beyond 50 ms (a task straddling FCP counts only from FCP on).
    const tbt = () => { v.tbt = tasks.reduce((sum, t) => sum + Math.max(0, t.end - Math.max(t.start, v.fcp) - 50), 0); };
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === 'first-contentful-paint') { v.fcp = e.startTime; tbt(); } }).observe({ type: 'paint', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) v.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) if (!e.hadRecentInput) v.cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) tasks.push({ start: e.startTime, end: e.startTime + e.duration }); tbt(); }).observe({ type: 'longtask', buffered: true });
  });
  await page.goto(url);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState('networkidle', { timeout: 30_000 });
  // LCP is final once the user interacts; a click on empty space ends it without navigating.
  await page.mouse.click(1, 1).catch(() => {});
  const v = await page.evaluate(() => (window as unknown as { __vitals: Vitals }).__vitals);
  await context.close();
  return v;
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

test.describe('core web vitals under Lighthouse throttling', () => {
  // Timing-sensitive: one at a time per worker, and the median of several cold loads.
  test.describe.configure({ mode: 'serial', timeout: 120_000 });

  for (const [name, path] of [['home', '/'], ['country polls', '/c/DEU'], ['party', 'party']] as const) {
    test(`${name}: LCP, CLS and blocking time within budget`, async ({ browser, request, baseURL }, info) => {
      const ids = await discoverIds(request);
      const url = path === 'party' ? `/party/${ids.partyId}` : path;
      const profile = isPhone(info) ? PROFILES.phone : PROFILES.desktop;
      const runs: Vitals[] = [];
      for (let i = 0; i < RUNS; i++) runs.push(await measure(browser, info.project.use as PlaywrightTestOptions, baseURL!, url, profile));
      const v = { fcp: median(runs.map((r) => r.fcp)), lcp: median(runs.map((r) => r.lcp)), cls: Math.max(...runs.map((r) => r.cls)), tbt: median(runs.map((r) => r.tbt)) };
      info.annotations.push({ type: 'vitals', description: `${isPhone(info) ? 'phone' : 'desktop'} profile, median of ${RUNS}: FCP ${Math.round(v.fcp)} ms, LCP ${Math.round(v.lcp)} ms, CLS ${v.cls.toFixed(3)} (worst), TBT ${Math.round(v.tbt)} ms` });
      expect(v.lcp, 'Largest Contentful Paint (ms)').toBeLessThanOrEqual(BUDGET.lcpMs);
      expect(v.cls, 'Cumulative Layout Shift').toBeLessThanOrEqual(BUDGET.cls);
      expect(v.tbt, 'Total Blocking Time (ms)').toBeLessThanOrEqual(BUDGET.tbtMs);
    });
  }
});

