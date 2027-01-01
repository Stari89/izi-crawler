import type { Page } from '@playwright/test';

import { expect, test, watchProblems } from './problems';

// Joining against the real API, with two browser profiles: Ana starts a crawl and shares its
// link, Bor opens it and asks, and Ana answers on her Crew tab. No test may get an answer that is
// not 2xx (the browser logs it as a console error), so wrong codes and an answer that comes
// second are left to the Jest flow tests.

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

test('two people: one invites, the other asks, is declined, asks again and is let in', async ({
  page,
  browser,
  baseURL,
}) => {
  // What another person changes comes by the poll, every four seconds.
  const soon = { timeout: 20_000 };

  // Ana: a crawl, and its code from Invite.
  await page.goto('/crawls');
  await page.getByRole('button', { name: 'Start a crawl' }).click();
  await page.getByLabel('Your name').fill('Ana');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(CRAWL_URL);
  await page.getByRole('tab', { name: 'Crew' }).click();
  await page.getByRole('link', { name: 'Invite', exact: true }).click();
  const code = (await page.getByLabel(/^Invite code /).innerText()).trim();
  expect(code).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
  await page.goBack();
  await expect(page.getByText('Members · 1', { exact: true })).toBeVisible();
  await expect(page.getByText(/Wants to join/)).toHaveCount(0);

  // Bor: another profile, so another device.
  const other = await browser.newContext({ baseURL });
  const guest = await other.newPage();
  const guestProblems = watchProblems(guest);
  const waiting = guest.getByTestId('form-screen');
  try {
    await guest.goto(`/join/${code}`);
    await guest.getByRole('button', { name: 'Show the crawl' }).click();
    await guest.getByLabel('Your name').fill('Bor');
    await guest.getByRole('button', { name: 'Ask to join' }).click();
    await expect(guest).toHaveURL(/\/join\/waiting$/);

    // Ana's Crew tab gets the request by itself, and the tab's icon counts it.
    const wants = page.getByTestId('wants-to-join');
    await expect(wants.getByText('Wants to join · 1', { exact: true })).toBeVisible(soon);
    await expect(wants.getByText('Bor', { exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Crew, 1 waiting to join' })).toBeVisible();
    await wants.getByRole('button', { name: 'Decline Bor' }).click();
    await expect(wants).toHaveCount(0);
    await expect(page.getByText('Members · 1', { exact: true })).toBeVisible();

    // Bor is told, by the poll, and asks again.
    await expect(waiting.getByText('You were not let in', { exact: true })).toBeVisible(soon);
    await waiting.getByRole('button', { name: 'Ask again' }).click();
    await expect(
      waiting.getByText('Waiting for an admin to let you in', { exact: true }),
    ).toBeVisible();

    // Ana lets him in: he is among the members, and his waiting screen opens the crawl.
    await wants.getByRole('button', { name: 'Let Bor in' }).click(soon);
    await expect(page.getByText('Members · 2', { exact: true })).toBeVisible();
    await expect(wants).toHaveCount(0);
    await expect(guest).toHaveURL(CRAWL_URL, soon);
    expect(CRAWL_URL.exec(guest.url())![1]).toBe(
      CRAWL_URL.exec(page.url().replace(/crew$/, 'map'))![1],
    );

    // Both see both members, and one admin.
    await guest.getByRole('tab', { name: 'Crew' }).click();
    for (const crew of [page, guest]) {
      await expect(crew.getByText('Members · 2', { exact: true })).toBeVisible();
      await expect(crew.getByText('Ana', { exact: true })).toBeVisible();
      await expect(crew.getByText('Bor', { exact: true })).toBeVisible();
      await expect(crew.getByText('Admin', { exact: true })).toHaveCount(1);
    }
    // A plain member where only admins let people in is shown no requests.
    await expect(guest.getByText(/Wants to join/)).toHaveCount(0);

    await deleteMyData(guest);
    expect(await guestProblems()).toEqual([]);
  } finally {
    await other.close();
  }
  // Bor's data went with him: Ana is alone in the crawl again.
  await expect(page.getByText('Members · 1', { exact: true })).toBeVisible(soon);
  await deleteMyData(page);
});
