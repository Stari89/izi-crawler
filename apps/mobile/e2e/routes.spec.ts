import { expect, test, type Locator, type Page } from '@playwright/test';

import { hrefPath } from '../src/dev/href-path';
import { screenList } from '../src/dev/screen-list';

// Collects page errors and console errors and warnings; `done()` returns them, and the caller asserts the list is empty.
// The arguments are included because React's messages are format strings ("%s prop ...") with the names in the arguments.
function watchProblems(page: Page) {
  const pending: Promise<string>[] = [];
  page.on('pageerror', (error) => pending.push(Promise.resolve(`pageerror: ${error.message}`)));
  page.on('console', (message) => {
    if (message.type() !== 'error' && message.type() !== 'warning') return;
    pending.push(
      Promise.all(message.args().map((arg) => arg.jsonValue().catch(() => '?'))).then(
        (args) => `console ${message.type()}: ${args.length ? args.join(' ') : message.text()}`,
      ),
    );
  });
  return { done: () => Promise.all(pending) };
}

async function settle(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState('networkidle');
}

for (const entry of screenList) {
  const name = entry.variant ? `${entry.title} (${entry.variant})` : entry.title;
  test(`opens ${name}`, async ({ page }) => {
    const watcher = watchProblems(page);
    // In development the health screen asks the API on the page's own host; there is none in a test.
    await page.route(/:3000\/health$/, (route) =>
      route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*' },
        json: { status: 'ok', version: 'test', checks: { database: 'up', storage: 'up' } },
      }),
    );
    await page.goto(hrefPath(entry.href));
    await settle(page);
    await expect(page.locator('body')).toHaveText(/\S/);
    // The dev list has one entry that is the Not found screen on purpose; no other may be it.
    const notFound = page.getByText('It may have ended, or the link is wrong.');
    if (entry.path === '/+not-found') await expect(notFound).toBeVisible();
    else await expect(notFound).toHaveCount(0);
    expect(await watcher.done()).toEqual([]);
  });
}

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

test('gradient text is painted with the gradient', async ({ page }) => {
  await page.goto('/');
  await settle(page);
  const texts = page.getByText('Create an account', { exact: true });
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
  // On Welcome the label sits inside a link that already carries it, so the text itself is hidden
  // from screen readers and the link is the one readable "Create an account".
  expect(style.hidden).toBe(true);
  await expect(page.getByRole('link', { name: 'Create an account' })).toHaveCount(1);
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

test('SOS sent stays on the browser back', async ({ page }) => {
  await page.goto('/crawl/friday-night/sos');
  await settle(page);
  const hold = page.getByRole('button', { name: 'Hold to send SOS' });
  const box = await hold.boundingBox();
  if (!box) throw new Error('no hold button');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  // The hold lasts 2 seconds (HOLD_MS in SosHoldButton).
  await expect(page).toHaveURL(/\/sos\/sent$/, { timeout: 6000 });
  await page.mouse.up();
  await expect(page.getByText('SOS sent').first()).toBeVisible();
  await page.goBack();
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/sos\/sent$/);
  await expect(page.getByText('SOS sent').first()).toBeVisible();
  // Twice: the block puts itself back each time.
  await page.goBack();
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/sos\/sent$/);
  await page.getByRole('button', { name: "I'm fine, end SOS" }).click();
  await expect(page).not.toHaveURL(/\/sos\/sent$/);
  await expect(page.getByText('SOS sent')).toHaveCount(0);
});

test('SOS sent stays on the browser back when entered from the crawl', async ({ page }) => {
  await page.goto('/crawl/friday-night/map');
  await settle(page);
  await page.getByRole('button', { name: /sos/i }).first().click();
  await expect(page).toHaveURL(/\/sos$/);
  const box = await page.getByRole('button', { name: 'Hold to send SOS' }).boundingBox();
  if (!box) throw new Error('no hold button');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(page).toHaveURL(/\/sos\/sent$/, { timeout: 6000 });
  await page.mouse.up();
  await page.goBack();
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/sos\/sent$/);
  await page.getByRole('button', { name: "I'm fine, end SOS" }).click();
  await expect(page).toHaveURL(/\/map$/);
  // The app's own back works again: it does not return to "SOS sent".
  await page.goBack();
  await page.waitForTimeout(300);
  await expect(page).not.toHaveURL(/\/sos\/sent$/);
  await expect(page.getByText('SOS sent')).toHaveCount(0);
});
