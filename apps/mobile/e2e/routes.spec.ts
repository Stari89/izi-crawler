import type { Locator, Page } from '@playwright/test';

import { resolveApiUrl } from '../src/api/api-url';
import { hrefPath } from '../src/dev/href-path';
import { screenList } from '../src/dev/screen-list';

import { fixturesOn } from './fixtures-on';
import { expect, test } from './problems';

async function settle(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState('networkidle');
}

for (const entry of screenList) {
  const name = entry.variant ? `${entry.title} (${entry.variant})` : entry.title;
  test(`opens ${name}`, async ({ page, browser, baseURL }) => {
    // A crawl that only a fixture holds is not found in a build without fixtures (the web image).
    // There the real crawl's screens are opened by a real flow instead: see crawl.spec.ts.
    if (entry.needsFixture) {
      test.skip(!(await fixturesOn(browser, baseURL)), 'this build has no fixtures');
    }
    await page.goto(hrefPath(entry.href));
    await settle(page);
    await expect(page.locator('body')).toHaveText(/\S/);
    // The dev list has one entry that is the Not found screen on purpose; no other may be it.
    const notFound = page.getByText('It may have ended, or the link is wrong.');
    if (entry.path === '/+not-found') await expect(notFound).toBeVisible();
    else await expect(notFound).toHaveCount(0);
  });
}

test("Dev → API health shows the API's answer", async ({ page, baseURL }) => {
  // The page's own host decides the API; the automatic problems fixture proves there was no CORS error.
  const expected = resolveApiUrl(undefined, undefined, new URL(baseURL!).hostname);
  await page.goto('/dev/health');
  await settle(page);
  await expect(page.getByText('Status: ok')).toBeVisible();
  await expect(page.getByText(`API: ${expected}`)).toBeVisible();
});

test('reloading a deep route keeps the screen', async ({ page }) => {
  await page.goto('/crawl/friday-night/chat');
  await expect(page.getByText('Friday night').first()).toBeVisible();
  await page.reload();
  await settle(page);
  await expect(page.getByText('Friday night').first()).toBeVisible();
});

test('an unknown URL shows Not found', async ({ page }) => {
  await page.goto('/nope');
  await settle(page);
  await expect(page.getByText(/not found/i)).toBeVisible();
  await expect(page.getByText('It may have ended, or the link is wrong.')).toBeVisible();
  await page.getByRole('link', { name: 'Back to Crawls' }).click();
  await expect(page).toHaveURL(/\/crawls$/);
  await expect(page.locator('body')).toHaveText(/\S/);
});

// Set by the image's smoke run (scripts/web-image-smoke.sh) and CI; the local export has no version.json.
const expectedVersion = process.env.EXPECTED_WEB_VERSION;

test('the served version.json carries the expected version', async ({ request }) => {
  test.skip(!expectedVersion, 'EXPECTED_WEB_VERSION is not set');
  const response = await request.get('/version.json');
  expect(response.status()).toBe(200);
  expect((await response.json()).version).toBe(expectedVersion);
});

test('a deep path loaded directly returns the app', async ({ request }) => {
  // Asked first, and alone, on a dev server that has built nothing yet, the bundle takes a while.
  test.setTimeout(180_000);
  const page = await request.get('/crawl/friday-night/map');
  expect(page.status()).toBe(200);
  expect(page.headers()['content-type']).toContain('text/html');
  // Bundle and asset paths are files only: a missing one is a 404, never the app's page.
  // Where the bundle lives is the server's own business (the export has it under /_expo/static,
  // the dev server builds it at the entry file's path), so the page says where: the missing file
  // is asked for next to the page's own script, with the same query.
  const scripts = [...(await page.text()).matchAll(/<script[^>]*\ssrc="([^"]+)"/g)];
  expect(scripts.length).toBeGreaterThan(0);
  for (const [, src] of scripts) {
    const bundle = new URL(src!.replaceAll('&amp;', '&'), 'http://page.invalid');
    const built = await request.get(bundle.pathname + bundle.search, { timeout: 150_000 });
    expect(built.status()).toBe(200);
    const file = bundle.pathname.slice(bundle.pathname.lastIndexOf('/') + 1);
    const extension = file.slice(file.lastIndexOf('.'));
    const missing = bundle.pathname.slice(0, -file.length) + 'no-such-file' + extension;
    expect((await request.get(missing + bundle.search)).status()).toBe(404);
  }
  expect((await request.get('/assets/no-such-file.png')).status()).toBe(404);
});

test('gradient text is painted with the gradient', async ({ page }) => {
  await page.goto('/profile');
  await settle(page);
  const texts = page.getByText('Dev', { exact: true });
  await expect(texts).toHaveCount(1);
  const style = await texts.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      image: s.backgroundImage,
      clip: s.backgroundClip || s.getPropertyValue('-webkit-background-clip'),
      color: s.color,
      hidden: !!el.closest('[aria-hidden="true"]'),
    };
  });
  expect(style.image).toContain('linear-gradient');
  expect(style.clip).toBe('text');
  expect(style.color).toMatch(/rgba\(\d+, \d+, \d+, 0\)|transparent/);
  // On Profile the label sits inside a link that already carries it, so the text itself is hidden
  // from screen readers and the link is the one readable "Dev".
  expect(style.hidden).toBe(true);
  await expect(page.getByRole('link', { name: 'Dev' })).toHaveCount(1);
});

test('/ opens Crawls: there is no Welcome screen', async ({ page }) => {
  await page.goto('/');
  await settle(page);
  await expect(page).toHaveURL(/\/crawls$/);
  await expect(page.getByRole('heading', { name: 'Crawls', exact: true })).toBeVisible();
});

// The tag of the topmost element painted at the centre of a locator's box ("input", "svg"), pointer-events ignored.
async function topmostAtCentre(locator: Locator) {
  // Overlays that let touches through (pointer-events: none) are skipped by elementFromPoint, but they
  // still paint; counting them is the point.
  await locator.page().addStyleTag({ content: '* { pointer-events: auto !important; }' });
  const box = await locator.boundingBox();
  if (!box) throw new Error('no box');
  return locator.page().evaluate(
    ([x, y]) => {
      const el = document.elementFromPoint(x, y);
      return el ? el.tagName.toLowerCase() : '';
    },
    [box.x + box.width / 2, box.y + box.height / 2],
  );
}

test('a focused field shows its ring and the typed text', async ({ page }) => {
  await page.goto('/sign-in');
  await settle(page);
  const email = page.getByPlaceholder('Email');
  const password = page.getByPlaceholder('Password');
  await email.click();
  await email.pressSequentially('ana@example.com');
  expect(await topmostAtCentre(email)).toBe('input');
  await expect(email).toHaveValue('ana@example.com');
  await expect(page.getByTestId('text-field-focus-ring')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(password).toBeFocused();
  await expect(page.getByTestId('text-field-focus-ring')).toHaveCount(1);
  expect(await topmostAtCentre(password)).toBe('input');

  await page.goto('/join');
  await settle(page);
  const code = page.getByLabel('Join code');
  await code.click();
  expect(await topmostAtCentre(code)).toBe('input');
  await expect(page.getByTestId('text-field-focus-ring')).toBeVisible();
});

test('icons show inside gradient fills', async ({ page }) => {
  await page.goto('/crawls');
  await settle(page);
  const icon = page.getByRole('button', { name: 'Crawl!' }).locator('svg').first();
  const hit = await topmostAtCentre(icon);
  // The svg, or one of its shapes.
  expect(['svg', 'path', 'circle', 'line', 'polyline', 'rect', 'g']).toContain(hit);
});

// Holds the SOS button on the open /sos screen until "SOS sent" opens.
async function holdUntilSent(page: Page) {
  const box = await page.getByRole('button', { name: 'Hold to send SOS' }).boundingBox();
  if (!box) throw new Error('no hold button');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  // The hold lasts 2 seconds (HOLD_MS in SosHoldButton).
  await expect(page).toHaveURL(/\/sos\/sent$/, { timeout: 6000 });
  await page.mouse.up();
  await expect(page.getByText('SOS sent').first()).toBeVisible();
}

// Back three times: each time the user stays on "SOS sent" and on the app's own origin.
async function backThreeTimes(page: Page) {
  // The block's entry is the one marked in history.state; back needs it to be there.
  await page.waitForFunction(() => history.state?.sosBlock === true);
  const origin = new URL(page.url()).origin;
  for (let i = 0; i < 3; i++) {
    await page.goBack();
    await page.waitForTimeout(300);
    expect(page.url()).toBe(`${origin}/crawl/friday-night/sos/sent`);
    await expect(page.getByText('SOS sent').first()).toBeVisible();
  }
}

// Ends the SOS, checks where the user lands, then goes back once: `before` is where that leads
// (never "SOS sent").
async function endSosAndGoBack(
  page: Page,
  landing: RegExp,
  before: RegExp,
  clicks: 'click' | 'dblclick' = 'click',
) {
  await page.getByRole('button', { name: "I'm fine, end SOS" })[clicks]();
  await expect(page).toHaveURL(landing);
  await expect(page.getByText('SOS sent')).toHaveCount(0);
  await page.goBack();
  await page.waitForTimeout(300);
  expect(page.url()).toMatch(before);
  // One more back reaches the blank page the test started from: no stray "SOS sent" entry is left.
  await page.goBack();
  await page.waitForTimeout(300);
  expect(page.url()).toBe('about:blank');
}

test('SOS sent stays on the browser back, reached by the hold from /sos', async ({ page }) => {
  await page.goto('/crawl/friday-night/sos');
  await settle(page);
  await holdUntilSent(page);
  await backThreeTimes(page);
  await endSosAndGoBack(page, /\/crawl\/friday-night\/map$/, /\/crawls$/);
});

test('SOS sent stays on the browser back after a deeper history', async ({ page }) => {
  // Crawls no longer leads to the sample crawl: it is loaded on top of Crawls in the history.
  await page.goto('/crawls');
  await settle(page);
  await page.goto('/crawl/friday-night/map');
  await settle(page);
  await page.getByRole('button', { name: /sos/i }).first().click();
  await expect(page).toHaveURL(/\/sos$/);
  await holdUntilSent(page);
  await backThreeTimes(page);
  await endSosAndGoBack(page, /\/crawl\/friday-night\/map$/, /\/crawls$/);
});

test('a double click on end SOS ends it once', async ({ page }) => {
  await page.goto('/crawl/friday-night/sos');
  await settle(page);
  await holdUntilSent(page);
  await page.waitForFunction(() => history.state?.sosBlock === true);
  await endSosAndGoBack(page, /\/crawl\/friday-night\/map$/, /\/crawls$/, 'dblclick');
});

test('after a reload on SOS sent two back presses leave the screen', async ({ page }) => {
  await page.goto('/crawl/friday-night/sos');
  await settle(page);
  await holdUntilSent(page);
  await page.waitForFunction(() => history.state?.sosBlock === true);
  const lengthBefore = await page.evaluate(() => history.length);
  // The sample SOS lives in memory, so after a reload there is no SOS and no block. Expo Router
  // rewrites history.state on load, so the block's old entry is not recognised: one back press does
  // nothing visible (accepted until the real SOS state survives a reload), but the user is not trapped.
  await page.reload();
  await settle(page);
  await expect(page).toHaveURL(/\/sos\/sent$/);
  await expect(page.getByText('SOS sent').first()).toBeVisible();
  expect(await page.evaluate(() => history.length)).toBe(lengthBefore);
  for (let i = 0; i < 2; i++) {
    await page.goBack();
    await page.waitForTimeout(300);
  }
  expect(page.url()).toBe('about:blank');
});

// The plus sheet is a sheet over the screen beneath, as on the phone.
async function openPlusSheet(page: Page) {
  await page.goto('/crawls');
  await settle(page);
  await page.getByRole('button', { name: 'Crawl!' }).click();
  await expect(page).toHaveURL(/\/new$/);
  await expect(page.getByText('Plan a crawl', { exact: true })).toBeVisible();
}

test('the plus sheet opens over Crawls', async ({ page }) => {
  await openPlusSheet(page);
  await expect(page.getByText('Crawls', { exact: true }).first()).toBeVisible();
  // The sheet sits at the bottom of the page.
  const sheet = await page.getByTestId('sheet-handle').boundingBox();
  const viewport = page.viewportSize();
  if (!sheet || !viewport) throw new Error('no box');
  expect(sheet.y).toBeGreaterThan(viewport.height / 2);
  // A click on the sheet itself, away from the rows, keeps it open.
  await page.mouse.click(viewport.width / 2, sheet.y + 2);
  await expect(page).toHaveURL(/\/new$/);
  // A click above the sheet closes it.
  await page.mouse.click(viewport.width / 2, 20);
  await expect(page).toHaveURL(/\/crawls$/);
  await expect(page.getByText('Plan a crawl', { exact: true })).toHaveCount(0);
  // Escape closes it too.
  await page.getByRole('button', { name: 'Crawl!' }).click();
  await expect(page).toHaveURL(/\/new$/);
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/crawls$/);
  // So does the backdrop's own control, for screen readers and keyboards.
  await page.getByRole('button', { name: 'Crawl!' }).click();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page).toHaveURL(/\/crawls$/);
});

test("the plus sheet's rows replace it", async ({ page }) => {
  await openPlusSheet(page);
  await page.getByText('Plan a crawl', { exact: true }).click();
  await expect(page).toHaveURL(/\/crawl\/plan$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/crawls$/);
  await expect(page.getByText('Plan a crawl', { exact: true })).toHaveCount(0);
});

test('a sheet URL opened directly has its parent beneath', async ({ page }) => {
  await page.goto('/new');
  await settle(page);
  await expect(page.getByText('Plan a crawl', { exact: true })).toBeVisible();
  await expect(page.getByText('Crawls', { exact: true }).first()).toBeVisible();
  await page.mouse.click((page.viewportSize()?.width ?? 0) / 2, 20);
  await expect(page).toHaveURL(/\/crawls$/);
  await expect(page.getByText('Plan a crawl', { exact: true })).toHaveCount(0);

  await page.goto('/crawl/plan/choose-route');
  await settle(page);
  await expect(page.getByText('Choose a route', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page).toHaveURL(/\/crawl\/plan$/);
  await expect(page.getByText('Choose a saved route').first()).toBeVisible();
});

test('Choose a route picks and closes', async ({ page }) => {
  await page.goto('/crawl/plan');
  await settle(page);
  await page.getByText('Choose a saved route').first().click();
  await expect(page).toHaveURL(/\/crawl\/plan\/choose-route$/);
  await page.getByText('Old town classic', { exact: true }).click();
  await expect(page).toHaveURL(/\/crawl\/plan\?routeId=old-town-classic$/);
  await expect(page.getByText('Choose a route', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Old town classic', { exact: true })).toBeVisible();
});

// The screen's heading is shown and the page is not blank.
async function expectScreen(page: Page, url: RegExp, heading: string) {
  await expect(page).toHaveURL(url);
  await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
  await expect(page.locator('body')).toHaveText(/\S/);
}

test('back and forward walk the same screens', async ({ page }) => {
  await page.goto('/crawls');
  await settle(page);
  await expectScreen(page, /\/crawls$/, 'Crawls');
  await page.getByRole('tab', { name: 'Routes' }).click();
  await expectScreen(page, /\/routes$/, 'Routes');
  await page.getByText('Old town classic', { exact: true }).click();
  await expectScreen(page, /\/route\/old-town-classic$/, 'Old town classic');
  await page.goBack();
  await expectScreen(page, /\/routes$/, 'Routes');
  await page.goBack();
  await expectScreen(page, /\/crawls$/, 'Crawls');
  await page.goForward();
  await expectScreen(page, /\/routes$/, 'Routes');
});

test("a pushed screen's back goes one screen back, or to Crawls when loaded directly", async ({
  page,
}) => {
  await page.goto('/routes');
  await settle(page);
  await page.getByText('Old town classic', { exact: true }).click();
  await expectScreen(page, /\/route\/old-town-classic$/, 'Old town classic');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expectScreen(page, /\/routes$/, 'Routes');

  // Loaded directly there is nothing to go back to: back leads to Crawls, as the phone always has a way out.
  await page.goto('/route/old-town-classic');
  await settle(page);
  await expectScreen(page, /\/route\/old-town-classic$/, 'Old town classic');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expectScreen(page, /\/crawls$/, 'Crawls');
});

test('switches, option rows and tabs expose their state and toggle on Space', async ({ page }) => {
  await page.goto('/crawl/friday-night/settings');
  await settle(page);
  const mute = page.getByRole('switch', { name: 'Mute notifications' });
  await expect(mute).toHaveAttribute('aria-checked', 'false');
  await mute.click();
  await expect(mute).toHaveAttribute('aria-checked', 'true');
  await mute.focus();
  await page.keyboard.press('Space');
  await expect(mute).toHaveAttribute('aria-checked', 'false');

  await page.goto('/crawl/friday-night/check-in');
  await settle(page);
  const radios = page.getByRole('radio');
  await expect(radios.nth(0)).toHaveAttribute('aria-checked', 'true');
  await expect(radios.nth(1)).toHaveAttribute('aria-checked', 'false');
  await radios.nth(1).click();
  await expect(radios.nth(1)).toHaveAttribute('aria-checked', 'true');
  await expect(radios.nth(0)).toHaveAttribute('aria-checked', 'false');
  await radios.nth(2).focus();
  await page.keyboard.press('Space');
  await expect(radios.nth(2)).toHaveAttribute('aria-checked', 'true');
  await expect(radios.nth(1)).toHaveAttribute('aria-checked', 'false');

  await page.goto('/crawls');
  await settle(page);
  await expect(page.getByRole('tab', { name: 'Crawls' })).toHaveAttribute('aria-selected', 'true');
  const routesTab = page.getByRole('tab', { name: 'Routes' });
  await expect(routesTab).toHaveAttribute('aria-selected', 'false');
  await routesTab.focus();
  await page.keyboard.press('Space');
  await expect(page).toHaveURL(/\/routes$/);
  await expect(page.getByRole('tab', { name: 'Routes' })).toHaveAttribute('aria-selected', 'true');

  const mine = page.getByRole('tab', { name: 'Mine' });
  await expect(page.getByRole('tab', { name: 'Nearby' })).toHaveAttribute('aria-selected', 'true');
  await expect(mine).toHaveAttribute('aria-selected', 'false');
  await mine.click();
  await expect(mine).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Shared' }).focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('tab', { name: 'Shared' })).toHaveAttribute('aria-selected', 'true');
});

test('Enter follows a focused link', async ({ page }) => {
  await page.goto('/sign-in');
  await settle(page);
  await page.getByRole('link', { name: 'Create an account' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Create an account', exact: true })).toBeVisible();

  await page.goto('/profile');
  await settle(page);
  await page.getByRole('link', { name: 'Dev' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/dev$/);
});

// Loaded directly, these screens have nothing beneath; their buttons go where the phone has the
// screen they were opened from.
test('buttons that go back work on a directly loaded page', async ({ page }) => {
  await page.goto('/crawl/friday-night/check-in');
  await settle(page);
  await page.getByRole('button', { name: 'Check in', exact: true }).click();
  await expect(page).toHaveURL(/\/crawl\/friday-night\/map$/);
  await expect(page.getByText('Crew is at Lajbah').first()).toBeVisible();

  await page.goto('/pick-place?crawlId=friday-night');
  await settle(page);
  await page.getByRole('button', { name: 'Use this place' }).click();
  await expect(page).toHaveURL(/\/crawl\/friday-night\/check-in$/);
  await expect(page.getByRole('heading', { name: 'Where is the crew?' })).toBeVisible();

  await page.goto('/pick-place');
  await settle(page);
  await page.getByRole('button', { name: 'Kavarna Rog' }).click();
  await expectScreen(page, /\/crawls$/, 'Crawls');
});
