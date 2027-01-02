import type { Page } from '@playwright/test';

import { expect, test, watchProblems } from './problems';

// Checking in against the real API, with two browser profiles: Ana starts a crawl and lets Bor
// in, Ana checks in at a place she names, and Bor sees the stop and adds himself to it. The page
// is given the location permission and a position: an input the browser test cannot give any
// other way, which hides no error. No test may get an answer that is not 2xx and none goes
// offline here (a failed request is a console error): refusals and everything with no connection
// are the Jest flow tests' (`src/test/flows-check-in.test.tsx`).

const CRAWL_URL = /\/crawl\/([0-9a-f-]{36})\/map$/;
const HERE = { latitude: 46.0511, longitude: 14.5051, accuracy: 9 };

async function deleteMyData(page: Page) {
  await page.goto('/profile');
  await page.getByRole('button', { name: 'Delete my data' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('No name yet', { exact: true })).toBeVisible();
}

test('two people: one checks in at a place she names, the other sees the stop and adds himself', async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  // What another person changes comes by the poll, every four seconds.
  const soon = { timeout: 20_000 };
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(HERE);

  // Ana: a crawl, and its code from Invite.
  await page.goto('/crawls');
  await page.getByRole('button', { name: 'Start a crawl' }).click();
  await page.getByLabel('Your name').fill('Ana');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(CRAWL_URL);
  await page.getByRole('tab', { name: 'Crew' }).click();
  await page.getByRole('link', { name: 'Invite', exact: true }).click();
  const code = (await page.getByLabel(/^Invite code /).innerText()).trim();
  await page.goBack();

  // Bor: another profile, so another device. His browser is given no position: when the app
  // asks for one (for the place he names) the browser refuses by itself.
  const other = await browser.newContext({ baseURL });
  const guest = await other.newPage();
  const guestProblems = watchProblems(guest);
  try {
    await guest.goto(`/join/${code}`);
    await guest.getByRole('button', { name: 'Show the crawl' }).click();
    await guest.getByLabel('Your name').fill('Bor');
    await guest.getByRole('button', { name: 'Ask to join' }).click();
    await page.getByTestId('wants-to-join').getByRole('button', { name: 'Let Bor in' }).click(soon);
    await expect(guest).toHaveURL(CRAWL_URL, soon);
    await guest.getByRole('tab', { name: 'Stops' }).click();
    // The tab's own line (Crawls, beneath, has one on its card).
    await expect(guest.getByText('No stops yet', { exact: true }).last()).toBeVisible();

    // Ana checks in: the crawl has been nowhere, so the name is asked for at once.
    await page.getByRole('button', { name: 'Check in', exact: true }).click();
    await expect(page).toHaveURL(/\/check-in$/);
    await expect(page.getByText('Where is the crew?', { exact: true })).toBeVisible();
    const checkInHere = page.getByRole('button', { name: 'Check in here' });
    await expect(checkInHere).toBeDisabled();
    await page.getByLabel('Name of the place').fill('Gostilna Lipa');
    await checkInHere.click();
    await expect(page).toHaveURL(/\/stops$/);
    const mine = page.getByTestId('stop-current');
    await expect(mine.getByText('Gostilna Lipa', { exact: true })).toBeVisible();
    await expect(mine.getByText('You', { exact: true })).toBeVisible();
    // Sent: nothing waits.
    await expect(page.getByText('Waiting to send', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Discard/ })).toHaveCount(0);
    // The Check in screen is gone.
    await expect(page.getByText('Where is the crew?', { exact: true })).toHaveCount(0);

    // Bor's Stops tab gets the stop by itself, with who made it.
    const theirs = guest.getByTestId('stop-current');
    await expect(theirs.getByText('Gostilna Lipa', { exact: true })).toBeVisible(soon);
    await expect(theirs.getByText('Ana', { exact: true })).toBeVisible();
    await expect(guest.getByText('Stops · 1', { exact: true })).toBeVisible();

    // He adds himself: the crew's place is chosen already, and no location is asked for.
    await guest.getByRole('button', { name: 'Check in', exact: true }).click();
    await expect(guest.getByRole('radio', { name: 'Gostilna Lipa, crew is here' })).toBeChecked();
    await guest.getByRole('button', { name: "I'm here too" }).click();
    await expect(guest).toHaveURL(/\/stops$/);
    await expect(theirs.getByText('Ana and You', { exact: true })).toBeVisible();
    await expect(guest.getByText('Stops · 1', { exact: true })).toBeVisible();
    await expect(mine.getByText('You and Bor', { exact: true })).toBeVisible(soon);

    // Bor moves the crew on, to a place he names; he gave no location, so it has no pin.
    await guest.getByRole('button', { name: 'Check in', exact: true }).click();
    await expect(guest.getByRole('radio', { name: 'Gostilna Lipa, You are here' })).toBeDisabled();
    await guest.getByRole('link', { name: 'Somewhere else' }).click();
    await expect(guest).toHaveURL(/\/pick-place/);
    await guest.getByLabel('Name of the place').fill('Pet klobukov');
    await guest.getByRole('button', { name: 'Check in here' }).click();
    await expect(guest).toHaveURL(/\/stops$/);
    await expect(theirs.getByText('Pet klobukov', { exact: true })).toBeVisible();
    await expect(guest.getByText('Stops · 2', { exact: true })).toBeVisible();
    await expect(mine.getByText('Pet klobukov', { exact: true })).toBeVisible(soon);
    await expect(mine.getByText('Bor', { exact: true })).toBeVisible();
    await expect(page.getByText('Stops · 2', { exact: true })).toBeVisible();

    // A reload keeps it all: the stops are in the device's database.
    await page.reload();
    await expect(mine.getByText('Pet klobukov', { exact: true })).toBeVisible();
    await expect(page.getByText('You and Bor', { exact: true })).toBeVisible();

    await deleteMyData(guest);
    expect(await guestProblems()).toEqual([]);
  } finally {
    await other.close();
  }
  // Bor's data went with him, and his check-ins stay, with nobody's name.
  await page.goto(page.url().replace(/\/[a-z-]+$/, '/stops'));
  await expect(page.getByText('You and Someone', { exact: true })).toBeVisible(soon);
  await expect(
    page.getByTestId('stop-current').getByText('Someone', { exact: true }),
  ).toBeVisible();
  await deleteMyData(page);
});
