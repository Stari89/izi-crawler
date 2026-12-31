import type { Page } from '@playwright/test';

import { resolveApiUrl } from '../src/api/api-url';

import { expect, test } from './problems';

// The identity against the real API: every test is a new browser profile, so a new device. A test
// that registers a person deletes it again through the app.

function watchApi(page: Page, baseURL: string | undefined): string[] {
  const api = resolveApiUrl(undefined, undefined, new URL(baseURL!).hostname)!;
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().startsWith(api)) requests.push(`${request.method()} ${request.url()}`);
  });
  return requests;
}

const nameField = (page: Page) => page.getByLabel('Your name');
const profileName = (page: Page) => page.getByTestId('profile-name');

async function nameIsSent(page: Page) {
  await page.goto('/dev/sync');
  await expect(page.getByText(/^Identity: [0-9a-f]{8}, registered$/)).toBeVisible();
  await expect(page.getByText('Nothing waiting', { exact: true })).toBeVisible();
}

async function deleteMyData(page: Page) {
  await page.goto('/profile');
  await page.getByRole('button', { name: 'Delete my data' }).click();
  await expect(page.getByText('Delete your data?', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('No name yet', { exact: true })).toBeVisible();
}

test('a first open asks nothing and tells the server nothing', async ({ page, baseURL }) => {
  const requests = watchApi(page, baseURL);
  await page.goto('/');
  await expect(page).toHaveURL(/\/crawls$/);
  await expect(page.getByTestId('profile-icon')).toBeVisible();
  await page.getByRole('button', { name: 'Profile' }).click();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByText('No name yet', { exact: true })).toBeVisible();
  await expect(nameField(page)).toHaveValue('');
  await page.goto('/dev/sync');
  await expect(page.getByText(/^Identity: [0-9a-f]{8}, not registered$/)).toBeVisible();
  await expect(page.getByText('Sync: quiet: not registered and nothing to send')).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(requests).toEqual([]);
});

test('starting asks for the name once, sends it, keeps it over a reload, and Delete my data removes it', async ({
  page,
}) => {
  await page.goto('/crawls');
  await page.getByRole('button', { name: 'Crawl!' }).click();
  // The sheet's row, by its second line: Crawls, beneath the sheet, has a button of the same name.
  await page.getByText('Right now, one tap', { exact: true }).click();
  await expect(page).toHaveURL(/\/who$/);
  const next = page.getByRole('button', { name: 'Continue' });
  await expect(next).toBeDisabled();
  await nameField(page).fill('   ');
  await expect(next).toBeDisabled();
  await nameField(page).fill('Ana');
  await next.click();
  // The crawl itself is crawl.spec.ts's.
  await expect(page).toHaveURL(/\/crawl\/[^/]+\/map$/);

  await nameIsSent(page);
  await expect(page.getByText('Name: Ana (sent)', { exact: true })).toBeVisible();

  await page.goto('/crawls');
  await expect(page.getByRole('button', { name: 'Profile' })).toHaveText('A');

  await page.goto('/profile');
  await expect(profileName(page)).toHaveText('Ana');
  await expect(nameField(page)).toHaveValue('Ana');
  await expect(page.getByText('Waiting to send')).toHaveCount(0);

  // A new name is saved when the field is left.
  await nameField(page).fill('Ana K');
  await nameField(page).blur();
  await expect(profileName(page)).toHaveText('Ana K');
  await nameIsSent(page);
  await expect(page.getByText('Name: Ana K (sent)', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Name: Ana K (sent)', { exact: true })).toBeVisible();

  await page.goto('/profile');
  await page.getByRole('button', { name: 'Delete my data' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(profileName(page)).toHaveText('Ana K');
  await deleteMyData(page);
  await expect(nameField(page)).toHaveValue('');
  await page.goto('/dev/sync');
  await expect(page.getByText(/^Identity: [0-9a-f]{8}, not registered$/)).toBeVisible();
  await expect(page.getByText('Name: None', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText(/^Identity: [0-9a-f]{8}, not registered$/)).toBeVisible();
});

test('with no connection a name waits and Delete my data needs a connection', async ({
  page,
  context,
}) => {
  await page.goto('/profile');
  await nameField(page).fill('Bo');
  await nameField(page).blur();
  await expect(profileName(page)).toHaveText('Bo');
  await nameIsSent(page);

  await page.goto('/profile');
  await expect(nameField(page)).toHaveValue('Bo');
  // The page's first sync has ended: a request cut off by going offline is a console error.
  await page.waitForLoadState('networkidle');
  await context.setOffline(true);
  const row = page.getByRole('button', { name: 'Delete my data' });
  await expect(page.getByText('Needs a connection', { exact: true })).toBeVisible();
  await expect(row).toBeDisabled();
  await nameField(page).fill('Bo B');
  await nameField(page).blur();
  await expect(profileName(page)).toHaveText('Bo B');
  await expect(page.getByText('Waiting to send', { exact: true })).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByText('Waiting to send', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Needs a connection', { exact: true })).toHaveCount(0);
  await deleteMyData(page);
});

test('joining asks for the name with the crawl, and not again', async ({ page }) => {
  await page.goto('/join');
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page).toHaveURL(/\/who$/);
  const who = page.url();
  const join = page.getByRole('button', { name: 'Join', exact: true });
  await expect(join).toBeDisabled();
  await nameField(page).fill('Cy');
  await join.click();
  await expect(page).toHaveURL(/\/location$/);
  // Location took the screen's place; opened again, it has the name and asks nothing.
  await page.goto(who);
  await expect(page.getByText("You'll join as Cy.", { exact: true })).toBeVisible();
  await expect(nameField(page)).toHaveCount(0);
  await nameIsSent(page);
  await deleteMyData(page);
});
