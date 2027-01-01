import type { Page } from '@playwright/test';

import { expect, test, watchProblems } from './problems';

// Asking to join against the real API, with two browser profiles: Ana starts a crawl and shares
// its link, Bor opens it. Nobody answers here: the Crew tab's "Let in" comes with its slice, and
// until then the answer is covered by `test:api`. No test may get an answer that is not 2xx (the
// browser logs it as a console error), so wrong codes are left to the Jest flow tests.

const CRAWL_URL = /\/crawl\/([0-9a-f-]{36})\/map$/;
const JOIN_LINK = /\/join\/([2-9A-HJ-NP-Z]{6})$/;

async function deleteMyData(page: Page) {
  await page.goto('/profile');
  await page.getByRole('button', { name: 'Delete my data' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('No name yet', { exact: true })).toBeVisible();
}

test('a shared link shows the crawl only when asked, and asking waits until cancelled', async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  // Ana: a crawl, and its link from Invite. This browser has no share sheet, so it is copied.
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/crawls');
  await page.getByRole('button', { name: 'Start a crawl' }).click();
  await page.getByLabel('Your name').fill('Ana');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(CRAWL_URL);
  await page.getByRole('tab', { name: 'Crew' }).click();
  await page.getByRole('link', { name: 'Invite', exact: true }).click();
  await page.getByRole('button', { name: 'Share join link' }).click();
  await expect(page.getByText('Link copied', { exact: true })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link.startsWith(baseURL!)).toBe(true);
  expect(link).toMatch(JOIN_LINK);
  const code = JOIN_LINK.exec(link)![1]!;

  // Bor: another profile, so another device.
  const other = await browser.newContext({ baseURL });
  const guest = await other.newPage();
  const guestProblems = watchProblems(guest);
  const api: string[] = [];
  guest.on('request', (request) => {
    if (new URL(request.url()).origin !== new URL(baseURL!).origin) api.push(request.url());
  });
  // Crawls is in the page too, beneath "Waiting to be let in", with the same line on its card.
  const waiting = guest.getByTestId('form-screen');
  const waitingLine = waiting.getByText('Waiting for an admin to let you in', { exact: true });
  try {
    // The link alone tells the server nothing.
    await guest.goto(link);
    await expect(guest.getByRole('button', { name: 'Show the crawl' })).toBeVisible();
    await expect(guest.getByLabel(`Invite code ${code.split('').join(' ')}`)).toBeVisible();
    // Long enough for a sync or a look-up to have left, were one started.
    await guest.waitForTimeout(1500);
    expect(api).toEqual([]);

    await guest.getByRole('button', { name: 'Show the crawl' }).click();
    await expect(guest.getByText('Started by Ana · 1 member', { exact: true })).toBeVisible();
    await expect(guest.getByText('Have the app?')).toBeVisible();
    const ask = guest.getByRole('button', { name: 'Ask to join' });
    await expect(ask).toBeDisabled();
    await guest.getByLabel('Your name').fill('Bor');
    await ask.click();
    await expect(guest).toHaveURL(/\/join\/waiting$/);
    await expect(waitingLine).toBeVisible();

    // A reload keeps it: the request is in the device's database.
    await guest.reload();
    await expect(waitingLine).toBeVisible();
    await waiting.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(guest).toHaveURL(/\/crawls$/);
    await expect(guest.getByText('Going out?', { exact: true })).toBeVisible();

    // Again, by the code typed on "Join a crawl": the device is known now, and has a name.
    await guest.getByRole('button', { name: 'Crawl!' }).click();
    await guest.getByText('Join a crawl', { exact: true }).click();
    await expect(guest).toHaveURL(/\/join$/);
    const join = guest.getByRole('button', { name: 'Join', exact: true });
    await expect(join).toBeDisabled();
    await guest.getByLabel('Join code').fill(`${code.slice(0, 3).toLowerCase()} ${code.slice(3)}`);
    await expect(guest.getByLabel('Join code')).toHaveValue(code);
    await join.click();
    await expect(guest).toHaveURL(new RegExp(`/join/${code}$`));
    await expect(
      guest.getByText("You'll ask as Bor. Someone in the crawl lets you in.", { exact: true }),
    ).toBeVisible();
    await guest.getByRole('button', { name: 'Ask to join' }).click();
    await expect(guest).toHaveURL(/\/join\/waiting$/);

    // Home has the request, and the plus sheet offers neither starting nor joining.
    await guest.goto('/crawls');
    await expect(guest.getByText('You asked to join', { exact: true })).toBeVisible();
    await guest.getByRole('button', { name: 'Crawl!' }).click();
    await expect(guest.getByText('You asked to join a crawl', { exact: true })).toHaveCount(2);
    await guest.goto('/crawls');
    await guest.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(guest.getByText('Going out?', { exact: true })).toBeVisible();

    await deleteMyData(guest);
    expect(await guestProblems()).toEqual([]);
  } finally {
    await other.close();
  }
  await deleteMyData(page);
});
