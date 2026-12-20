import { expect, test, type Page } from '@playwright/test';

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
    await page.goto(hrefPath(entry.href));
    await settle(page);
    await expect(page.locator('body')).toHaveText(/\S/);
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
