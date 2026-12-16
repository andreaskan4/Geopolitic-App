import { test, expect, discoverIds, settle, horizontalOverflow, isPhone } from './helpers';

// Every route, in every browser and screen size: it renders its heading, logs no errors and
// never makes the page scroll sideways.
const routes: { name: string; path: (ids: Awaited<ReturnType<typeof discoverIds>>) => string; heading: RegExp }[] = [
  { name: 'home', path: () => '/', heading: /Who.s ahead/ },
  { name: 'latest polls', path: () => '/polls', heading: /polls/i },
  { name: 'data', path: () => '/about', heading: /data/i },
  { name: 'vote (guest)', path: () => '/vote', heading: /./ },
  { name: 'sign in', path: () => '/login', heading: /Sign in/i },
  { name: 'register', path: () => '/register', heading: /account|register/i },
  { name: 'country polls', path: (i) => `/c/${i.iso3}`, heading: /Germany/ },
  { name: 'country elections', path: (i) => `/c/${i.iso3}/elections`, heading: /Germany/ },
  { name: 'country regions', path: (i) => `/c/${i.iso3}/regions`, heading: /Germany/ },
  { name: 'country parties', path: (i) => `/c/${i.iso3}/parties`, heading: /Germany/ },
  { name: 'country system', path: (i) => `/c/${i.iso3}/system`, heading: /Germany/ },
  { name: 'country community', path: (i) => `/c/${i.iso3}/community`, heading: /Germany/ },
  { name: 'region', path: (i) => `/c/${i.iso3}/regions/${i.regionCode}`, heading: /./ },
  { name: 'election', path: (i) => `/election/${i.electionId}`, heading: /election/i },
  { name: 'party', path: (i) => `/party/${i.partyId}`, heading: /./ },
  { name: 'party profile', path: (i) => `/party/${i.partyId}/profile`, heading: /./ },
  { name: 'party members', path: (i) => `/party/${i.partyId}/members`, heading: /./ },
  { name: 'not found', path: () => '/no-such-page', heading: /doesn.t exist/i },
];

for (const r of routes) {
  test(`${r.name} renders without errors or sideways scrolling`, async ({ page, request }, info) => {
    const ids = await discoverIds(request);
    await page.goto(r.path(ids));
    await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText(r.heading);
    await settle(page);
    expect(await horizontalOverflow(page), 'elements wider than the screen').toBeNull();
    if (isPhone(info)) {
      // Nothing the reader needs should hide behind the fixed bottom navigation.
      const footer = page.locator('.site-footer');
      // Off-screen sections render (and grow) as they come into view, so keep going until the end.
      let lastHeight = -1;
      await expect.poll(() => page.evaluate((prev) => {
        window.scrollTo(0, document.documentElement.scrollHeight);
        const h = document.documentElement.scrollHeight;
        const atBottom = Math.ceil(window.scrollY + window.innerHeight) >= h - 1;
        return { h, settled: atBottom && h === prev };
      }, lastHeight).then((r) => { lastHeight = r.h; return r.settled; }), { intervals: [150, 250, 400] }).toBe(true);
      const nav = await page.locator('.tabbar').boundingBox();
      const foot = await footer.boundingBox();
      expect(nav && foot && foot.y + foot.height <= nav.y + 1, 'footer clears the bottom navigation').toBeTruthy();
    }
  });
}

test('client-side navigation between sections works', async ({ page, request }) => {
  const ids = await discoverIds(request);
  await page.goto(`/c/${ids.iso3}`);
  await settle(page);
  for (const tab of ['Elections', 'Parties', 'How elections work', 'Polls']) {
    await page.getByRole('navigation', { name: /sections/ }).getByRole('link', { name: tab, exact: true }).click();
    await expect(page.getByRole('navigation', { name: /sections/ }).getByRole('link', { name: tab, exact: true })).toHaveClass(/active/);
    await settle(page);
  }
});
