import type { Page } from '@playwright/test';

import { expect, test } from './problems';

// Starting a crawl against the real API: every test is a new browser profile, so a new device.
// A test that registers a person deletes it again through the app, and its crawl with it. These
// tests are also how a build without fixtures (the web image) gets the real crawl's screens
// opened: the dev list's entries for them need a fixture.

const CRAWL_URL = /\/crawl\/([0-9a-f-]{36})\/map$/;
// The name made for a crawl with none: the weekday and the part of the day.
const MADE_NAME = /^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day (morning|afternoon|night)$/;

// An invite code: 6 characters, none of which reads like another.
const INVITE_CODE = /^[2-9A-HJ-NP-Z]{6}$/;
const CRAWL_NAME = 'Stag night';

const tab = (page: Page, name: string) => page.getByRole('tab', { name });
// The title row's back, while one tab has been open: each opened tab keeps its own title row in
// the page.
const back = (page: Page) => page.getByRole('button', { name: 'Back', exact: true });
// The crawl's title row. Crawls, beneath the crawl, has the name on its card too.
const title = (page: Page) => page.getByText(MADE_NAME).last();

async function startFirstCrawl(page: Page, name: string): Promise<string> {
  await page.goto('/crawls');
  await expect(page.getByText('Going out?', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Start a crawl' }).click();
  await expect(page).toHaveURL(/\/who$/);
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(CRAWL_URL);
  return CRAWL_URL.exec(page.url())![1]!;
}

async function crawlIsSent(page: Page) {
  await page.goto('/dev/sync');
  await expect(page.getByText(/^Identity: [0-9a-f]{8}, registered$/)).toBeVisible();
  await expect(page.getByText('Nothing waiting', { exact: true })).toBeVisible();
  await expect(page.getByText(/^\S+ \(sent\)$/)).toHaveCount(1);
}

// Two crawls the server has: the ended one and the new one.
async function crawlIsSent2(page: Page) {
  await page.goto('/dev/sync');
  await expect(page.getByText('Nothing waiting', { exact: true })).toBeVisible();
  await expect(page.getByText(/^\S+ \(sent\)$/)).toHaveCount(2);
}

async function deleteMyData(page: Page) {
  await page.goto('/profile');
  await page.getByRole('button', { name: 'Delete my data' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('No name yet', { exact: true })).toBeVisible();
}

test('a started crawl opens on its own screens, is sent, and Home leads back to it', async ({
  page,
}) => {
  const crawlId = await startFirstCrawl(page, 'Ana');

  // Only what is true: no SOS and no crew strip; "Check in" is real.
  await expect(title(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'SOS' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Check in', exact: true })).toBeVisible();
  await expect(page.getByText(/Crew is at/)).toHaveCount(0);

  await tab(page, 'Stops').click();
  await expect(page).toHaveURL(new RegExp(`/crawl/${crawlId}/stops$`));
  // The Stops tab's line: the card on Crawls, beneath, has the same words.
  await expect(page.getByText('No stops yet', { exact: true }).last()).toBeVisible();
  await tab(page, 'Chat').click();
  await expect(page.getByText('Ana started the crawl', { exact: true })).toBeVisible();
  await tab(page, 'Crew').click();
  await expect(page.getByText('Members · 1', { exact: true })).toBeVisible();
  await expect(page.getByText('Admin', { exact: true })).toBeVisible();

  // Invite: the code the server made and the link to share, and nothing of what is not built.
  await page.getByRole('link', { name: 'Invite', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/crawl/${crawlId}/invite$`));
  await expect(page.getByText(INVITE_CODE)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Share join link' })).toBeVisible();
  await expect(page.getByText(/QR|[Oo]bserver/)).toHaveCount(0);
  // Invite's own back: the tabs beneath keep theirs in the page, hidden.
  await back(page).filter({ visible: true }).click();
  await expect(page).toHaveURL(new RegExp(`/crawl/${crawlId}/crew$`));

  // Crawl settings: the admin names the crawl, and who lets people in is theirs to choose.
  await page.getByRole('button', { name: 'Crawl settings' }).click();
  await expect(page).toHaveURL(new RegExp(`/crawl/${crawlId}/settings$`));
  const name = page.getByLabel('Name');
  await expect(name).toBeEditable();
  await expect(name).toHaveValue('');
  await expect(name).toHaveAttribute('placeholder', MADE_NAME);
  await expect(page.getByRole('radio', { name: 'Only admins' })).toBeChecked();
  await page.getByRole('radio', { name: 'Any member' }).click();
  await expect(page.getByRole('radio', { name: 'Any member' })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Any member' })).toBeEnabled();
  await name.fill(CRAWL_NAME);
  // The save is no outbox entry: without this wait the next page load could cut it off.
  const saved = page.waitForResponse(
    (response) => response.request().method() === 'POST' && response.url().endsWith('/settings'),
  );
  await name.blur();
  expect((await saved).ok()).toBe(true);

  await crawlIsSent(page);

  // Home: the crawl, live, under its new name, and the way back into it.
  await page.goto('/crawls');
  await expect(page.getByText('Live now', { exact: true })).toBeVisible();
  await expect(page.getByText(CRAWL_NAME, { exact: true })).toBeVisible();
  await expect(page.getByText(MADE_NAME)).toHaveCount(0);
  await expect(page.getByText('No stops yet', { exact: true })).toBeVisible();
  await expect(page.getByText('Start a crawl', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to crawl' }).click();
  await expect(page).toHaveURL(new RegExp(`/crawl/${crawlId}/map$`));
  await back(page).click();
  await expect(page).toHaveURL(/\/crawls$/);

  // One crawl at a time.
  await page.getByRole('button', { name: 'Crawl!' }).click();
  await expect(page.getByRole('button', { name: 'Start a crawl' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Join a crawl' })).toBeDisabled();
  await expect(page.getByText('You are in a crawl', { exact: true })).toHaveCount(2);

  // The site's own address opens straight to the crawl, and a reload keeps it.
  await page.goto('/');
  await expect(page).toHaveURL(new RegExp(`/crawl/${crawlId}/map$`));
  await page.reload();
  await expect(page.getByText(CRAWL_NAME, { exact: true }).last()).toBeVisible();
  // What was chosen is what the server has: the reload read it again.
  await page.goto(`/crawl/${crawlId}/settings`);
  await expect(page.getByLabel('Name')).toHaveValue(CRAWL_NAME);
  await expect(page.getByRole('radio', { name: 'Any member' })).toBeChecked();
  await page.goto(`/crawl/${crawlId}/map`);
  await back(page).click();
  await expect(page).toHaveURL(/\/crawls$/);
  await expect(page.getByText('Live now', { exact: true })).toBeVisible();

  // Deleting the person removes the crawl here too.
  await deleteMyData(page);
  await page.goto('/crawls');
  await expect(page.getByText('Going out?', { exact: true })).toBeVisible();
  await page.goto(`/crawl/${crawlId}/map`);
  await expect(page.getByText('Crawl not found', { exact: true })).toBeVisible();
});

test('a crawl is ended in its settings, moves to Past, and opens as the Past crawl', async ({
  page,
}) => {
  const crawlId = await startFirstCrawl(page, 'Eva');
  const pastUrl = new RegExp(`/crawl/${crawlId}/past$`);
  const endTheCrawl = page.getByRole('button', { name: 'End the crawl', exact: true });
  await tab(page, 'Crew').click();
  await page.getByRole('button', { name: 'Crawl settings' }).click();
  await expect(page).toHaveURL(new RegExp(`/crawl/${crawlId}/settings$`));

  // It asks first, and "Cancel" changes nothing.
  await endTheCrawl.click();
  await expect(page.getByText('End the crawl?', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByText('End the crawl?', { exact: true })).toHaveCount(0);

  await endTheCrawl.click();
  await expect(page.getByText('End the crawl?', { exact: true })).toBeVisible();
  await endTheCrawl.click();

  // Home, with the crawl under Past and the offer to start another.
  await expect(page).toHaveURL(/\/crawls$/);
  await expect(page.getByText('Going out?', { exact: true })).toBeVisible();
  await expect(page.getByText('Live now', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Past', { exact: true })).toBeVisible();
  await expect(
    page.getByText(/^Ended (Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2} [A-Z][a-z]{2}$/),
  ).toBeVisible();

  // The row opens the Past crawl: only what is true of it.
  await page.getByText(MADE_NAME).click();
  await expect(page).toHaveURL(pastUrl);
  await expect(page.getByText('Ended', { exact: true })).toBeVisible();
  await expect(page.getByText('1 member · No stops', { exact: true })).toBeVisible();
  await expect(page.getByText('Watch the montage', { exact: true })).toHaveCount(0);
  await back(page).click();
  await expect(page).toHaveURL(/\/crawls$/);

  // The server has the end, and the device's copy is the server's.
  await page.goto('/dev/sync');
  await expect(page.getByText('Nothing waiting', { exact: true })).toBeVisible();
  await expect(page.getByText(/^\S+ \(sent\)$/)).toHaveCount(1);
  await expect(page.getByText(/^Ended \d{4}-\d\d-\d\dT\S+Z$/)).toHaveCount(1);

  // The crawl's old addresses lead to the Past crawl, which survives a reload; the site's own
  // address opens Crawls again.
  await page.goto(`/crawl/${crawlId}/map`);
  await expect(page).toHaveURL(pastUrl);
  await expect(page.getByText('1 member · No stops', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('1 member · No stops', { exact: true })).toBeVisible();
  await page.goto(`/crawl/${crawlId}/settings`);
  await expect(page).toHaveURL(pastUrl);
  // An ended crawl has no invite.
  await page.goto(`/crawl/${crawlId}/invite`);
  await expect(page).toHaveURL(pastUrl);
  await expect(page.getByText(INVITE_CODE)).toHaveCount(0);
  await page.goto('/');
  await expect(page).toHaveURL(/\/crawls$/);

  // A new crawl can start, in one tap now, and the ended one stays under Past.
  await page.getByRole('button', { name: 'Start a crawl' }).click();
  await expect(page).toHaveURL(CRAWL_URL);
  expect(CRAWL_URL.exec(page.url())![1]).not.toBe(crawlId);
  await back(page).click();
  await expect(page.getByText('Live now', { exact: true })).toBeVisible();
  await expect(page.getByText('Past', { exact: true })).toBeVisible();
  await crawlIsSent2(page);

  await deleteMyData(page);
});

test('with no connection "End the crawl" is off, and works when the connection is back', async ({
  page,
  context,
}) => {
  const crawlId = await startFirstCrawl(page, 'Fin');
  await crawlIsSent(page);
  await page.goto(`/crawl/${crawlId}/settings`);
  const endTheCrawl = page.getByRole('button', { name: 'End the crawl', exact: true });
  await expect(endTheCrawl).toBeEnabled();

  // The page's first sync has ended: a request cut off by going offline is a console error.
  await page.waitForLoadState('networkidle');
  await context.setOffline(true);
  // All three actions of "The crawl" say why they are off.
  await expect(page.getByText('Needs a connection', { exact: true })).toHaveCount(3);
  await expect(endTheCrawl).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Leave the crawl', exact: true })).toBeDisabled();
  // The name and who lets people in need one too.
  await expect(page.getByTestId('settings-need-connection')).toBeVisible();
  await expect(page.getByLabel('Name')).not.toBeEditable();
  await expect(page.getByRole('radio', { name: 'Any member' })).toBeDisabled();

  await context.setOffline(false);
  await expect(endTheCrawl).toBeEnabled();
  await expect(page.getByLabel('Name')).toBeEditable();
  await expect(page.getByTestId('settings-need-connection')).toHaveCount(0);
  await endTheCrawl.click();
  await endTheCrawl.click();
  await expect(page).toHaveURL(/\/crawls$/);
  await expect(page.getByText('Past', { exact: true })).toBeVisible();
  await deleteMyData(page);
});

test('with no connection a crawl starts, waits, and is sent when the connection is back', async ({
  page,
  context,
}) => {
  await page.goto('/crawls');
  await expect(page.getByText('Going out?', { exact: true })).toBeVisible();
  // The page's first sync has ended: a request cut off by going offline is a console error.
  await page.waitForLoadState('networkidle');
  await context.setOffline(true);
  await expect(page.getByText('Offline', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Start a crawl' }).click();
  await page.getByLabel('Your name').fill('Bo');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(CRAWL_URL);
  const crawlId = CRAWL_URL.exec(page.url())![1]!;
  // In the crawl's title row (Crawls, beneath, has its own).
  await expect(page.getByText('Offline', { exact: true }).last()).toBeVisible();
  await back(page).click();
  await expect(page.getByText('Live now', { exact: true })).toBeVisible();
  await expect(page.getByText('Waiting to send', { exact: true })).toBeVisible();

  // No invite yet: the server makes the code. It appears by itself when the crawl is sent.
  await page.getByRole('button', { name: 'Back to crawl' }).click();
  await tab(page, 'Crew').click();
  await page.getByRole('link', { name: 'Invite', exact: true }).click();
  await expect(
    page.getByText('The invite appears when you are back online.', { exact: true }),
  ).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText(INVITE_CODE)).toBeVisible();
  await page.goto('/crawls');

  await expect(page.getByText('No stops yet', { exact: true })).toBeVisible();
  await expect(page.getByText('Waiting to send', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Offline', { exact: true })).toHaveCount(0);
  await crawlIsSent(page);
  await page.goto(`/crawl/${crawlId}/chat`);
  await expect(page.getByText('Bo started the crawl', { exact: true })).toBeVisible();
  await deleteMyData(page);
});

test('a crawl started with no connection can be discarded, and the server never hears of it', async ({
  page,
  context,
}) => {
  await page.goto('/crawls');
  await expect(page.getByText('Going out?', { exact: true })).toBeVisible();
  // The page's first sync has ended: a request cut off by going offline is a console error.
  await page.waitForLoadState('networkidle');
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Start a crawl' }).click();
  await page.getByLabel('Your name').fill('Cy');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(CRAWL_URL);

  await tab(page, 'Crew').click();
  await page.getByRole('button', { name: 'Crawl settings' }).click();
  await page.getByRole('button', { name: 'Discard' }).click();
  await expect(page).toHaveURL(/\/crawls$/);
  await expect(page.getByText('Going out?', { exact: true })).toBeVisible();
  await expect(page.getByText('Live now', { exact: true })).toHaveCount(0);

  // The name is still sent; no crawl is.
  await context.setOffline(false);
  await page.goto('/dev/sync');
  await expect(page.getByText(/^Identity: [0-9a-f]{8}, registered$/)).toBeVisible();
  await expect(page.getByText('Nothing waiting', { exact: true })).toBeVisible();
  await expect(page.getByText('No crawls', { exact: true })).toBeVisible();
  await deleteMyData(page);
});

test('with a name already, the plus sheet starts a crawl in one tap and is gone', async ({
  page,
}) => {
  await page.goto('/profile');
  await page.getByLabel('Your name').fill('Di');
  await page.getByLabel('Your name').blur();
  await expect(page.getByTestId('profile-name')).toHaveText('Di');

  await page.goto('/crawls');
  await page.getByRole('button', { name: 'Crawl!' }).click();
  await expect(page).toHaveURL(/\/new$/);
  // The sheet's row, by its second line: Crawls, beneath the sheet, has a button of the same name.
  await page.getByText('Right now, one tap', { exact: true }).click();
  await expect(page).toHaveURL(CRAWL_URL);
  await expect(title(page)).toBeVisible();
  await expect(page.getByTestId('sheet-handle')).toHaveCount(0);
  // Back leads to Crawls, and the sheet does not come back.
  await back(page).click();
  await expect(page).toHaveURL(/\/crawls$/);
  await expect(page.getByText('Live now', { exact: true })).toBeVisible();
  await expect(page.getByTestId('sheet-handle')).toHaveCount(0);

  await crawlIsSent(page);
  await deleteMyData(page);
});

test('a crawl the device does not have is not found', async ({ page }) => {
  await page.goto('/crawl/00000000-0000-7000-8000-00000000dead/map');
  await expect(page.getByText('Crawl not found', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Back to Crawls' }).click();
  await expect(page).toHaveURL(/\/crawls$/);
});
