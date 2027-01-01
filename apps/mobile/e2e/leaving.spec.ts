import type { Page } from '@playwright/test';

import { expect, test, watchProblems } from './problems';

// Leaving against the real API, with two browser profiles: Bor joins Ana's crawl and leaves it,
// then Ana, the last one in it, leaves too, which ends it. Being removed is not here: nothing in
// the app removes a member yet (the Jest flow tests and the test against the API cover it).

const CRAWL_URL = /\/crawl\/([0-9a-f-]{36})\/map$/;

async function deleteMyData(page: Page) {
  await page.goto('/profile');
  await page.getByRole('button', { name: 'Delete my data' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('No name yet', { exact: true })).toBeVisible();
}

async function openSettings(page: Page) {
  await page.getByRole('tab', { name: 'Crew' }).click();
  await page.getByRole('button', { name: 'Crawl settings' }).click();
  await expect(page).toHaveURL(/\/settings$/);
}

test('a member leaves and keeps the crawl under Past; the last one to leave ends it', async ({
  page,
  browser,
  baseURL,
}) => {
  // What another person changes comes by the poll, every four seconds.
  const soon = { timeout: 20_000 };

  // Ana: a crawl with a name, and its code from Invite.
  await page.goto('/crawls');
  await page.getByRole('button', { name: 'Start a crawl' }).click();
  await page.getByLabel('Your name').fill('Ana');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(CRAWL_URL);
  await page.getByRole('tab', { name: 'Crew' }).click();
  await page.getByRole('link', { name: 'Invite', exact: true }).click();
  const code = (await page.getByLabel(/^Invite code /).innerText()).trim();
  await page.goBack();
  await expect(page.getByText('Members · 1', { exact: true })).toBeVisible();

  // Bor: another profile, so another device.
  const other = await browser.newContext({ baseURL });
  const guest = await other.newPage();
  const guestProblems = watchProblems(guest);
  try {
    await guest.goto(`/join/${code}`);
    await guest.getByRole('button', { name: 'Show the crawl' }).click();
    await guest.getByLabel('Your name').fill('Bor');
    await guest.getByRole('button', { name: 'Ask to join' }).click();
    await expect(guest).toHaveURL(/\/join\/waiting$/);
    await page.getByRole('button', { name: 'Let Bor in' }).click(soon);
    await expect(page.getByText('Members · 2', { exact: true })).toBeVisible();
    await expect(guest).toHaveURL(CRAWL_URL, soon);

    // Bor, a plain member, can leave and cannot end. He is asked first.
    await openSettings(guest);
    await expect(guest.getByRole('button', { name: 'End the crawl' })).toHaveCount(0);
    await guest.getByRole('button', { name: 'Leave the crawl' }).click();
    await expect(guest.getByText('Leave the crawl?', { exact: true })).toBeVisible();
    await guest.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(guest.getByText('Leave the crawl?', { exact: true })).toHaveCount(0);
    await guest.getByRole('button', { name: 'Leave the crawl' }).click();
    await expect(guest.getByText('Leave the crawl?', { exact: true })).toBeVisible();
    await guest.getByRole('button', { name: 'Leave the crawl' }).click();

    // He is on Crawls, alone, with the crawl under Past as one he left.
    await expect(guest).toHaveURL(/\/crawls$/);
    await expect(guest.getByText('Going out?', { exact: true })).toBeVisible();
    await expect(guest.getByText('You left this crawl', { exact: true })).toBeVisible();
    await expect(guest.getByText('Live now', { exact: true })).toHaveCount(0);

    // Ana's Crew tab loses him by itself.
    await expect(page.getByText('Members · 1', { exact: true })).toBeVisible(soon);
    await expect(page.getByText('Bor', { exact: true })).toHaveCount(0);

    // Ana is the last one: leaving ends the crawl, and the question says so.
    await page.getByRole('button', { name: 'Crawl settings' }).click();
    await page.getByRole('button', { name: 'Leave the crawl' }).click();
    await expect(
      page.getByText('You are the last one here, so this ends the crawl.', { exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Leave the crawl' }).click();
    await expect(page).toHaveURL(/\/crawls$/);
    await expect(page.getByText(/^Ended /)).toBeVisible();
    await expect(page.getByText('You left this crawl', { exact: true })).toHaveCount(0);

    // The end reaches Bor with his next sync: the crawl is an ended one for him too.
    await guest.reload();
    await expect(guest.getByText(/^Ended /)).toBeVisible(soon);
    await expect(guest.getByText('You left this crawl', { exact: true })).toHaveCount(0);

    await deleteMyData(guest);
    expect(await guestProblems()).toEqual([]);
  } finally {
    await other.close();
  }
  await deleteMyData(page);
});
