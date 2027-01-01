import type { Browser, Page } from '@playwright/test';

import { expect, test, watchProblems } from './problems';

// Who is sent a request to join, against the real API, with three browser profiles: Ana starts a
// crawl and lets Bor in, and Cita asks. Bor's device holds her request only while he may answer
// it: when the crawl lets any member answer, and when he is an admin. The Crew tab hides what
// the person may not answer by itself, so what the device holds is read on Dev → Sync.

const CRAWL_URL = /\/crawl\/([0-9a-f-]{36})\/map$/;
// What another person changes comes by the poll, every four seconds.
const soon = { timeout: 20_000 };

async function deleteMyData(page: Page) {
  await page.goto('/profile');
  await page.getByRole('button', { name: 'Delete my data' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('No name yet', { exact: true })).toBeVisible();
}

async function another(browser: Browser, baseURL: string | undefined) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  return { context, page, problems: watchProblems(page) };
}

async function asks(page: Page, code: string, name: string) {
  await page.goto(`/join/${code}`);
  await page.getByRole('button', { name: 'Show the crawl' }).click();
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Ask to join' }).click();
  await expect(page).toHaveURL(/\/join\/waiting$/);
}

// How far the device has read the crawl's feed.
async function position(page: Page, crawlId: string): Promise<string> {
  await page.goto('/dev/sync');
  const line = page.getByText(/^Feed position: \d+$/);
  await expect(line).toBeVisible();
  const text = await line.innerText();
  await page.goto(`/crawl/${crawlId}/crew`);
  return text;
}

// How many requests the device holds, whatever its screens show of them, once it has read the
// crawl's feed as far as `readTo` says (another device's position). The page is loaded anew,
// which syncs.
async function holds(page: Page, crawlId: string, count: 'none' | number, readTo?: string) {
  await expect(async () => {
    await page.goto('/dev/sync');
    if (readTo)
      await expect(page.getByText(readTo, { exact: true })).toBeVisible({ timeout: 6_000 });
    await expect(page.getByText(`Requests to join held: ${count}`, { exact: true })).toBeVisible({
      timeout: 6_000,
    });
  }).toPass({ timeout: 40_000 });
  await page.goto(`/crawl/${crawlId}/crew`);
  await expect(page.getByText(/^Members · \d+$/)).toBeVisible();
}

async function setLetsIn(admin: Page, crawlId: string, option: 'Only admins' | 'Any member') {
  await admin.getByRole('button', { name: 'Crawl settings' }).click();
  // The press saves it: the server's answer is awaited, so that leaving the screen cuts no call.
  const saved = admin.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      response.url().endsWith(`/crawls/${crawlId}/settings`) &&
      response.ok(),
  );
  await admin.getByRole('radio', { name: option }).click();
  await saved;
  await expect(admin.getByRole('radio', { name: option })).toBeChecked(soon);
  await admin.goBack();
}

test('a request to join is on a device only while its person may answer it', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(240_000);

  await page.goto('/crawls');
  await page.getByRole('button', { name: 'Start a crawl' }).click();
  await page.getByLabel('Your name').fill('Ana');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(CRAWL_URL);
  const crawlId = CRAWL_URL.exec(page.url())![1]!;
  await page.getByRole('tab', { name: 'Crew' }).click();
  await page.getByRole('link', { name: 'Invite', exact: true }).click();
  const code = (await page.getByLabel(/^Invite code /).innerText()).trim();
  await page.goBack();

  const bor = await another(browser, baseURL);
  const cita = await another(browser, baseURL);
  try {
    await asks(bor.page, code, 'Bor');
    await page.getByRole('button', { name: 'Let Bor in' }).click(soon);
    await expect(bor.page).toHaveURL(CRAWL_URL, soon);
    const letCitaIn = (on: Page) => on.getByRole('button', { name: 'Let Cita in' });

    // Only admins let people in: the admin has Cita's request, and Bor's device never gets it.
    await asks(cita.page, code, 'Cita');
    await expect(letCitaIn(page)).toBeVisible(soon);
    // Bor's device has read the feed as far as hers, the request's change included.
    await holds(bor.page, crawlId, 'none', await position(page, crawlId));
    await expect(letCitaIn(page)).toBeVisible(soon);

    // Any member: it comes to him. Only admins again: it is taken from his device.
    await setLetsIn(page, crawlId, 'Any member');
    await expect(letCitaIn(bor.page)).toBeVisible(soon);
    await holds(bor.page, crawlId, 1);
    await setLetsIn(page, crawlId, 'Only admins');
    await expect(letCitaIn(bor.page)).toHaveCount(0, soon);
    await holds(bor.page, crawlId, 'none');
    await expect(letCitaIn(page)).toBeVisible(soon);

    // An admin has it, and one who stops being an admin has not.
    await page.getByRole('button', { name: 'Bor', exact: true }).click();
    await page.getByRole('button', { name: 'Make admin' }).click();
    await page.getByRole('button', { name: 'Make admin' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0, soon);
    await expect(letCitaIn(bor.page)).toBeVisible(soon);
    await bor.page.getByRole('button', { name: 'Crawl settings' }).click();
    await bor.page.getByRole('button', { name: 'Stop being an admin' }).click();
    await bor.page.getByRole('button', { name: 'Stop being an admin' }).click();
    await expect(
      bor.page.getByText('Only an admin can change these.', { exact: true }),
    ).toBeVisible(soon);
    await holds(bor.page, crawlId, 'none');
    await expect(letCitaIn(bor.page)).toHaveCount(0);

    // The admin still has it, and answers it.
    await letCitaIn(page).click(soon);
    await expect(cita.page).toHaveURL(CRAWL_URL, soon);

    await deleteMyData(cita.page);
    await deleteMyData(bor.page);
    expect(await cita.problems()).toEqual([]);
    expect(await bor.problems()).toEqual([]);
  } finally {
    await cita.context.close();
    await bor.context.close();
  }
  await deleteMyData(page);
});
