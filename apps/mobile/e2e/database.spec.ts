import type { Browser, Page } from '@playwright/test';

import { expect, test } from './problems';

// Whether this build has fixtures, as the page itself says on Dev → Database ("Fixtures: on|off").
// The environment cannot tell: a dev server has fixtures, the built web image has none.
async function fixturesOn(browser: Browser, baseURL: string | undefined): Promise<boolean> {
  const page = await browser.newPage({ baseURL });
  try {
    await page.goto('/dev/database');
    const line = page.getByText(/^Fixtures: (on|off)$/);
    await expect(line).toBeVisible();
    return (await line.textContent()) === 'Fixtures: on';
  } finally {
    await page.close();
  }
}

async function counterOf(page: Page): Promise<number> {
  // Waits for a real number: "Counter: -" shows until the live query answers.
  const text = await page.getByText(/^Counter: \d+$/).textContent();
  return Number(text!.replace('Counter: ', ''));
}

test('the database opens, counts and survives a reload', async ({ page }) => {
  await page.goto('/dev/database');
  await expect(page.getByText(/^Open: /)).toBeVisible();
  const before = await counterOf(page);
  await page.getByRole('button', { name: 'Add one' }).click();
  await expect(page.getByText(`Counter: ${before + 1}`, { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText(/^Open: /)).toBeVisible();
  await expect(page.getByText(`Counter: ${before + 1}`, { exact: true })).toBeVisible();
});

test('leaving the screen and coming back shows the database again', async ({ page }) => {
  await page.goto('/dev');
  const entry = page.locator('a[href="/dev/database"]');
  await entry.click();
  await expect(page.getByText(/^Open: /)).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/dev$/);
  await entry.click();
  await expect(page.getByText(/^Open: /)).toBeVisible();
  // Straight back and in again, several times, without waiting for the opening to settle.
  for (let i = 0; i < 8; i++) {
    await page.goBack();
    await expect(page).toHaveURL(/\/dev$/);
    await entry.click();
    await expect(page).toHaveURL(/\/dev\/database$/);
  }
  await expect(page.getByText(/^Open: /)).toBeVisible();
  await expect(page.getByText(/^Could not open/)).toHaveCount(0);
});

test('the counter fixture shows 41', async ({ page, browser, baseURL }) => {
  test.skip(!(await fixturesOn(browser, baseURL)), 'this build has no fixtures');
  await page.goto('/dev/database?fixture=counter');
  await expect(page.getByText('Fixture: counter', { exact: true })).toBeVisible();
  await expect(page.getByText('Counter: 41', { exact: true })).toBeVisible();
});

test('without fixtures the parameter is ignored', async ({ page, browser, baseURL }) => {
  test.skip(
    await fixturesOn(browser, baseURL),
    'only a build without fixtures ignores the parameter',
  );
  await page.goto('/dev/database?fixture=counter');
  await expect(page.getByText(/^Open: /)).toBeVisible();
  await expect(page.getByText('Fixture: none', { exact: true })).toBeVisible();
});

test('the page is isolated', async ({ page }) => {
  await page.goto('/dev/database');
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
});

test('a second tab cannot open the database and says so, and opens it once the first is closed', async ({
  page,
  context,
}) => {
  await page.goto('/dev/database');
  await expect(page.getByText(/^Open: /)).toBeVisible();

  const second = await context.newPage();
  const problems: string[] = [];
  second.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  second.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') {
      problems.push(`console ${message.type()}: ${message.text()}`);
    }
  });
  // The whole app needs the database: the second tab says so on any route, and can try again.
  await second.goto('/crawls');
  await expect(second.getByText('could not open its data', { exact: false })).toBeVisible();
  await expect(second.getByText('It may be open in another tab.', { exact: false })).toBeVisible();
  await expect(second.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(second.locator('body')).toHaveText(/\S/);
  // The first tab keeps working.
  await page.getByRole('button', { name: 'Add one' }).click();
  await expect(page.getByText(/^Counter: \d+$/)).toBeVisible();

  await page.close();
  await second.getByRole('button', { name: 'Try again' }).click();
  await expect(second.getByRole('heading', { name: 'Crawls', exact: true })).toBeVisible();
  expect(problems).toEqual([]);
});
