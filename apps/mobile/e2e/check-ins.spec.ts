import type { Page } from '@playwright/test';

import { expect, test, watchProblems } from './problems';

// Checking in against the real API, with two browser profiles: Ana starts a crawl and lets Bor
// in, Ana checks in at a place she names, and Bor sees the stop and adds himself to it with one
// tap. Where the crew is shows on the strip, on Home's card and on the Crew tab. Ana changes
// the venue of the stop she made and Bor sees it; Bor undoes his own check-in there and Ana sees
// that. The stops are on the Past crawl once the crawl has ended, and open read-only. The page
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

test('two people: one checks in at a place she names, the other sees the stop and adds himself; the strip, Home and the Crew tab follow; she changes the venue, he undoes his check-in, and the Past crawl has the stops', async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  // Two profiles and several waits for the poll: more than the default half minute on a busy
  // machine.
  test.setTimeout(240_000);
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
    // Nothing says where the crew is before the first stop.
    await expect(page.getByTestId('crew-strip')).toHaveCount(0);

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

    // He adds himself with one tap on the stop's row: no screen between, and no second stop.
    const hereToo = guest.getByRole('button', { name: "I'm here too, at Gostilna Lipa" });
    await hereToo.click();
    await expect(theirs.getByText('Ana and You', { exact: true })).toBeVisible();
    await expect(guest).toHaveURL(/\/stops$/);
    await expect(hereToo).toHaveCount(0);
    await expect(guest.getByText('Stops · 1', { exact: true })).toBeVisible();
    await expect(guest.getByText('Your check-in is waiting to send')).toHaveCount(0);
    await expect(mine.getByText('You and Bor', { exact: true })).toBeVisible(soon);

    // Both are with the crew now, on either Crew tab.
    const withTheCrew = (of: Page, name: string) =>
      of.getByTestId('member-row').filter({ hasText: name }).getByText('With the crew');
    await page.getByRole('tab', { name: 'Crew' }).click();
    await expect(withTheCrew(page, 'Ana')).toBeVisible();
    await expect(withTheCrew(page, 'Bor')).toBeVisible();
    // The strip on the Map says where the crew is and for how long, and opens the Stops tab.
    await guest.getByRole('tab', { name: 'Map' }).click();
    const theirStrip = guest.getByTestId('crew-strip');
    await expect(theirStrip.getByText('Crew is at Gostilna Lipa', { exact: true })).toBeVisible();
    await expect(theirStrip.getByText(/^\d+ min$/)).toBeVisible();
    await theirStrip.getByRole('button').click();
    await expect(guest).toHaveURL(/\/stops$/);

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
    // Ana is on the Crew tab: the crew moved on with Bor, and she has not checked in there.
    await expect(withTheCrew(page, 'Bor')).toBeVisible(soon);
    await expect(withTheCrew(page, 'Ana')).toHaveCount(0, soon);
    await page.getByRole('tab', { name: 'Map' }).click();
    await expect(
      page.getByTestId('crew-strip').getByText('Crew is at Pet klobukov', { exact: true }),
    ).toBeVisible();
    // Home's card says the same.
    await page.goto('/crawls');
    await expect(page.getByText('Live now', { exact: true })).toBeVisible();
    await expect(page.getByText('Crew is at Pet klobukov', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Back to crawl' }).click();
    await page.getByRole('tab', { name: 'Stops' }).click();
    await expect(mine.getByText('Pet klobukov', { exact: true })).toBeVisible();
    await expect(mine.getByText('Bor', { exact: true })).toBeVisible();
    await expect(page.getByText('Stops · 2', { exact: true })).toBeVisible();

    // A reload keeps it all: the stops are in the device's database.
    await page.reload();
    await expect(mine.getByText('Pet klobukov', { exact: true })).toBeVisible();
    await expect(page.getByText('You and Bor', { exact: true })).toBeVisible();

    // Ana opens the stop she made: who checked in, whoever made it first.
    await page.getByRole('button', { name: /^Gostilna Lipa, / }).click();
    await expect(page).toHaveURL(/\/stop\/[0-9a-f-]{36}$/);
    const herPeople = page.getByTestId('stop-person');
    await expect(herPeople).toHaveCount(2);
    await expect(herPeople.nth(0).getByText('You', { exact: true })).toBeVisible();
    await expect(herPeople.nth(0).getByText(/^Checked the crew in · /)).toBeVisible();
    await expect(herPeople.nth(1).getByText('Bor', { exact: true })).toBeVisible();
    // She changes its venue to another name: the whole stop moves, and the screen shows it.
    await page.getByRole('button', { name: 'Change venue' }).click();
    await expect(page).toHaveURL(/\/venue$/);
    const change = page.getByRole('button', { name: 'Change venue' });
    await expect(change).toBeDisabled();
    await page.getByLabel('Name of the place').fill('Lipa pod gradom');
    await change.click();
    await expect(page).toHaveURL(/\/stop\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { name: 'Lipa pod gradom' })).toBeVisible();
    await expect(herPeople).toHaveCount(2);

    // Bor's Stops tab follows by itself. He did not make that stop: he may undo his own
    // check-in there, and nothing else.
    const moved = guest.getByRole('button', { name: /^Lipa pod gradom, / });
    await expect(moved).toBeVisible(soon);
    await expect(guest.getByText('Gostilna Lipa', { exact: true })).toHaveCount(0);
    await moved.click();
    await expect(guest).toHaveURL(/\/stop\/[0-9a-f-]{36}$/);
    await expect(guest.getByTestId('stop-person')).toHaveCount(2);
    await expect(guest.getByRole('button', { name: 'Change venue' })).toHaveCount(0);
    await expect(guest.getByRole('button', { name: /^Undo / })).toHaveCount(1);
    // It asks first.
    await guest.getByRole('button', { name: 'Undo your check-in' }).click();
    await expect(guest.getByText('Undo your check-in?', { exact: true })).toBeVisible();
    await guest.getByRole('button', { name: 'Undo check-in', exact: true }).click();
    await expect(guest.getByTestId('stop-person')).toHaveCount(1);
    await expect(guest.getByRole('button', { name: /^Undo / })).toHaveCount(0);
    // Ana's open Stop screen loses his row by itself.
    await expect(herPeople).toHaveCount(1, soon);
    await page.goBack();
    await expect(page).toHaveURL(/\/stops$/);
    await guest.goBack();
    await expect(guest).toHaveURL(/\/stops$/);

    await deleteMyData(guest);
    expect(await guestProblems()).toEqual([]);
  } finally {
    await other.close();
  }
  // Bor's data went with him, and his check-ins stay, with nobody's name.
  await page.goto(page.url().replace(/\/[a-z-]+$/, '/stops'));
  await expect(page.getByTestId('stop-current').getByText('Someone', { exact: true })).toBeVisible(
    soon,
  );

  // Ana ends the crawl: its Past crawl lists the stops, the oldest first and numbered.
  await page.getByRole('tab', { name: 'Crew' }).click();
  await page.getByRole('button', { name: 'Crawl settings' }).click();
  const endTheCrawl = page.getByRole('button', { name: 'End the crawl', exact: true });
  await endTheCrawl.click();
  await expect(page.getByText('End the crawl?', { exact: true })).toBeVisible();
  await endTheCrawl.click();
  await expect(page).toHaveURL(/\/crawls$/);
  await page.getByText(/^Ended /).click();
  await expect(page).toHaveURL(/\/past$/);
  await expect(page.getByText('1 member · 2 stops', { exact: true })).toBeVisible();
  const rows = page.getByTestId('past-stops').getByTestId('numbered-stop');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).getByText('Lipa pod gradom', { exact: true })).toBeVisible();
  await expect(rows.nth(1).getByText('Pet klobukov', { exact: true })).toBeVisible();
  await expect(rows.nth(0).getByText(/^\d\d:\d\d · \d+ min$/)).toBeVisible();
  // A stop of a crawl that has ended opens read-only.
  await rows.nth(0).click();
  await expect(page).toHaveURL(/\/stop\/[0-9a-f-]{36}$/);
  await expect(page.getByText(/^Arrived \d\d:\d\d · Stayed \d+ min$/)).toBeVisible();
  await expect(page.getByTestId('stop-person')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /^Undo / })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Change venue' })).toHaveCount(0);
  await deleteMyData(page);
});
