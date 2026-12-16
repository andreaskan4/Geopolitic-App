import { defineConfig, devices, type Project } from '@playwright/test';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

// On non-Ubuntu Linux, scripts/webkit-linux-compat.sh puts WebKit's missing libraries inside its own
// bundle, where Playwright's host check doesn't look. Skip that check once the script has run.
const compat = path.join(process.env.PLAYWRIGHT_BROWSERS_PATH ?? path.join(homedir(), '.cache', 'ms-playwright'), 'webkit-compat');
if (process.platform === 'linux' && existsSync(compat)) process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';

// End-to-end tests against the production build (web/dist served by the API), run in every
// browser engine at desktop, tablet and phone sizes. `npm run test:e2e` from the project root.
const PORT = Number(process.env.E2E_PORT ?? 4317);

const BROWSER_PROJECTS = ['desktop-chromium', 'desktop-firefox', 'desktop-webkit', 'tablet-webkit', 'phone-chromium', 'phone-chromium-small', 'phone-webkit', 'phone-firefox'];

export default defineConfig({
  testDir: './e2e',
  outputDir: './e2e/.results',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: [['list'], ['html', { outputFolder: './e2e/.report', open: 'never' }], ['json', { outputFile: './e2e/.report-json/results.json' }]],
  timeout: 45_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  // Every browser/device project runs everything except vitals.spec.ts. The two vitals projects
  // (Chromium, which exposes the DevTools throttling they need) wait for all of them, then run alone.
  projects: [
    ...([
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'desktop-firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'desktop-webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'tablet-webkit', use: { ...devices['iPad Mini'] } },
    { name: 'phone-chromium', use: { ...devices['Pixel 7'] } },
    { name: 'phone-chromium-small', use: { ...devices['Galaxy S8'] } },
    { name: 'phone-webkit', use: { ...devices['iPhone 15'] } },
    // Firefox has no mobile emulation (isMobile), but a phone viewport with touch covers the layout.
    { name: 'phone-firefox', use: { browserName: 'firefox' as const, viewport: { width: 390, height: 844 }, hasTouch: true } },
    ] satisfies Project[]).map((p): Project => ({ ...p, testIgnore: /vitals\.spec\.ts/ })),
    { name: 'vitals-phone', testMatch: /vitals\.spec\.ts/, use: { ...devices['Pixel 7'] }, dependencies: BROWSER_PROJECTS },
    { name: 'vitals-desktop', testMatch: /vitals\.spec\.ts/, use: { ...devices['Desktop Chrome'] }, dependencies: ['vitals-phone'] },
  ],
  webServer: {
    // Builds the site, then serves it with a throwaway copy of the database (see e2e/serve.mjs).
    command: `npm run build --prefix .. && node e2e/serve.mjs`,
    env: { E2E_PORT: String(PORT) },
    url: `http://127.0.0.1:${PORT}/api/meta`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
