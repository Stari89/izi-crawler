import type { Page } from '@playwright/test';

import { fixturesOn } from './fixtures-on';
import { expect, test } from './problems';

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
