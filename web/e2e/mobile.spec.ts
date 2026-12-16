import { test, expect, discoverIds, settle, isPhone, isTouch } from './helpers';

// Phone and tablet behaviour: the compact header, bottom navigation, touch interactions and sizing.
test.describe('phone layout', () => {
  test.beforeEach(({}, info) => test.skip(!isPhone(info), 'phone-sized projects only'));

  test('header is one compact row and the bottom bar navigates', async ({ page }) => {
    await page.goto('/');
    await settle(page);
    const header = await page.locator('.site-header').boundingBox();
    expect(header!.height).toBeLessThanOrEqual(60);
    const bar = page.getByRole('navigation', { name: 'Main' }).filter({ has: page.locator('.tabbar__item') });
    await expect(bar).toBeVisible();
    const items = bar.getByRole('link');
    await expect(items).toHaveCount(4);
    for (const box of await items.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()))) {
      expect(box.height, 'tab bar item height').toBeGreaterThanOrEqual(44);
      expect(box.width, 'tab bar item width').toBeGreaterThanOrEqual(64);
    }
    await items.filter({ hasText: 'Polls' }).tap();
    await expect(page).toHaveURL(/\/polls$/);
    await expect(items.filter({ hasText: 'Polls' })).toHaveClass(/active/);
    await items.filter({ hasText: 'Data' }).tap();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/About the data/);
  });

  test('search opens across the header and finds a country', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Search countries and parties' }).tap();
    const input = page.getByRole('combobox', { name: 'Find a country or party' });
    await expect(input).toBeVisible();
    await expect(input).toBeFocused();
    await expect(page.locator('.wordmark')).toBeHidden();
    await input.fill('Germ');
    const option = page.getByRole('option', { name: /Germany/ }).first();
    await expect(option).toBeVisible();
    const box = await option.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await option.tap();
    await expect(page).toHaveURL(/\/c\/DEU$/);
    await expect(page.locator('.wordmark')).toBeVisible();
  });

  test('form fields are at least 16px so iOS does not zoom on focus', async ({ page }) => {
    for (const path of ['/login', '/register', '/c/DEU']) {
      await page.goto(path);
      await settle(page);
      // Only fields that bring up the keyboard or a picker trigger the zoom; checkboxes don't.
      const small = await page.locator('input:visible:not([type=checkbox]):not([type=radio]), select:visible, textarea:visible').evaluateAll((els) =>
        els.map((e) => ({ name: e.getAttribute('aria-label') ?? e.getAttribute('name') ?? e.tagName, size: parseFloat(getComputedStyle(e).fontSize) })).filter((e) => e.size < 16));
      expect(small, `fields under 16px on ${path}`).toEqual([]);
    }
  });

  test('poll table scrolls sideways inside its panel with the date column pinned', async ({ page }) => {
    await page.goto('/c/DEU');
    await settle(page);
    const wrap = page.locator('.table-scroll');
    await wrap.scrollIntoViewIfNeeded();
    const { scrollWidth, clientWidth } = await wrap.evaluate((e) => ({ scrollWidth: e.scrollWidth, clientWidth: e.clientWidth }));
    expect(scrollWidth).toBeGreaterThan(clientWidth);
    const firstCell = wrap.locator('tbody tr').first().locator('td').first();
    const before = await firstCell.boundingBox();
    await wrap.evaluate((e) => { e.scrollLeft = 200; });
    const after = await firstCell.boundingBox();
    expect(Math.abs(after!.x - before!.x), 'first column stays put').toBeLessThan(2);
  });

  test('country tabs stay reachable while scrolling and keep the active tab in view', async ({ page }) => {
    await page.goto('/c/DEU/community');
    await settle(page);
    const tabs = page.getByRole('navigation', { name: /sections/ });
    const active = tabs.locator('a.active');
    await expect(active).toHaveText('Community');
    await expect(active).toBeInViewport();
    await page.goto('/c/DEU');
    await settle(page);
    await page.evaluate(() => window.scrollBy(0, 1500));
    const box = await tabs.boundingBox();
    const header = await page.locator('.site-header').boundingBox();
    expect(box!.y, 'tabs stick under the header').toBeLessThanOrEqual(header!.height + 2);
  });
});

test.describe('touch interactions', () => {
  test.beforeEach(({}, info) => test.skip(!isTouch(info), 'touch projects only'));

  test('tapping the map previews a country before opening it', async ({ page }) => {
    await page.goto('/');
    const germany = page.locator('.map-country--data[data-iso="DEU"]');
    await page.getByRole('button', { name: 'Europe' }).tap();
    // Wait for the worker to finish projecting the Europe view before aiming at Germany.
    await expect(page.locator('.map-svg[data-view="europe"] .map-country--data[data-iso="DEU"]')).toBeAttached();
    const b = (await germany.boundingBox())!;
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    const sheet = page.getByRole('dialog', { name: 'Germany' });
    await expect(sheet).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
    await sheet.getByRole('link', { name: 'Open Germany' }).tap();
    await expect(page).toHaveURL(/\/c\/DEU$/);
  });

  test('tapping the trend chart shows a reading that stays on screen', async ({ page }) => {
    await page.goto('/c/DEU');
    await settle(page);
    const plot = page.locator('.chart rect[tabindex="0"]').first();
    await plot.scrollIntoViewIfNeeded();
    const b = (await plot.boundingBox())!;
    const vw = page.viewportSize()!.width;
    for (const fx of [0.1, 0.5, 0.95]) {
      await page.touchscreen.tap(b.x + b.width * fx, b.y + b.height / 2);
      const tip = page.locator('.chart .tooltip');
      await expect(tip).toBeVisible();
      const t = (await tip.boundingBox())!;
      expect(t.x).toBeGreaterThanOrEqual(0);
      expect(t.x + t.width).toBeLessThanOrEqual(vw + 1);
    }
    // Tapping elsewhere dismisses it.
    await page.getByRole('heading', { name: 'Polling trend' }).tap();
    await expect(page.locator('.chart .tooltip')).toHaveCount(0);
  });

  test('controls are large enough to tap', async ({ page }) => {
    await page.goto('/c/DEU');
    await settle(page);
    const small = await page.locator('main button:visible, main select:visible, .tabs a, .legend button').evaluateAll((els) =>
      els.map((e) => { const r = e.getBoundingClientRect(); return { text: (e.textContent ?? '').trim().slice(0, 30), w: Math.round(r.width), h: Math.round(r.height) }; })
        .filter((r) => r.w > 0 && (r.h < 32 || r.w < 24)));
    expect(small, 'controls smaller than 32px tall or 24px wide').toEqual([]);
  });
});

test('reduced motion turns off entrance animations', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'emulateMedia reducedMotion is checked once, in Chromium');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/c/DEU');
  await settle(page);
  const durations = await page.locator('.page, .tab-panel, .trend-line, .avg-row__bar').evaluateAll((els) =>
    els.map((e) => parseFloat(getComputedStyle(e).animationDuration) + parseFloat(getComputedStyle(e).animationDelay)));
  expect(durations.length).toBeGreaterThan(0);
  for (const d of durations) expect(d).toBeLessThan(0.01);
});

test('no page loads JavaScript it does not need', async ({ page, request }) => {
  const ids = await discoverIds(request);
  const scripts: string[] = [];
  page.on('request', (r) => { if (r.resourceType() === 'script') scripts.push(new URL(r.url()).pathname); });
  await page.goto(`/party/${ids.partyId}/profile`);
  await settle(page);
  // Unrelated pages are separate chunks that this route never fetches.
  for (const other of ['Vote-', 'CountryRegions-', 'PartyMembers-', 'Auth-']) {
    expect(scripts.some((s) => s.includes(other)), `${other} chunk loaded on the party profile`).toBeFalsy();
  }
});
