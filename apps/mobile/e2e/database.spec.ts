import type { Page } from '@playwright/test';

import { expect, test } from './problems';

// Set when the tests run against a built image or a dev server (the image has no fixtures).
const external = !!process.env.WEB_BASE_URL;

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

test('leaving the screen and coming back opens the database again', async ({ page }) => {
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

test('the counter fixture shows 41', async ({ page }) => {
  test.skip(external, 'the built image has no fixtures');
  await page.goto('/dev/database?fixture=counter');
  await expect(page.getByText('Fixture: counter', { exact: true })).toBeVisible();
  await expect(page.getByText('Counter: 41', { exact: true })).toBeVisible();
});

test('without fixtures the parameter is ignored', async ({ page }) => {
  test.skip(!external, 'only the build without fixtures ignores the parameter');
  await page.goto('/dev/database?fixture=counter');
  await expect(page.getByText(/^Open: /)).toBeVisible();
  await expect(page.getByText('Fixture: none', { exact: true })).toBeVisible();
});

test('the page is isolated', async ({ page }) => {
  await page.goto('/dev/database');
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
});

test('a second tab cannot open the database and says so', async ({ page, context }) => {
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
  await second.goto('/dev/database');
  await expect(second.getByText(/^Could not open: /)).toBeVisible();
  await expect(second.locator('body')).toHaveText(/\S/);
  expect(problems).toEqual([]);
});
