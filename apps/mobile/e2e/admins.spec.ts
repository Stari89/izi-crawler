import type { Browser, Page } from '@playwright/test';

import { FIXTURE_CRAWL_ID, FIXTURE_MEMBER_ID } from '../src/dev/fixture-ids';
import { fixturesOn } from './fixtures-on';
import { expect, test, watchProblems } from './problems';

// What an admin does to the crew, against the real API, with three browser profiles: Ana starts a
// crawl and lets Bor and Cita in, makes Bor an admin from his sheet (by the keyboard alone),
// Bor removes Cita, and Ana stops being an admin. No answer here is a refusal: the browser logs
// one as a console error, which fails the test (the Jest flow tests have every refusal).

const CRAWL_URL = /\/crawl\/([0-9a-f-]{36})\/map$/;
// What another person changes comes by the poll, every four seconds.
const soon = { timeout: 20_000 };

async function deleteMyData(page: Page) {
  await page.goto('/profile');
  await page.getByRole('button', { name: 'Delete my data' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('No name yet', { exact: true })).toBeVisible();
}

const members = (page: Page, count: number) =>
  expect(page.getByText(`Members · ${count}`, { exact: true })).toBeVisible(soon);

// Another profile, so another device: it asks by the code, and `admin` lets it in.
async function joins(
  browser: Browser,
  baseURL: string | undefined,
  admin: Page,
  code: string,
  name: string,
) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  const problems = watchProblems(page);
  await page.goto(`/join/${code}`);
  await page.getByRole('button', { name: 'Show the crawl' }).click();
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Ask to join' }).click();
  await expect(page).toHaveURL(/\/join\/waiting$/);
  await admin.getByRole('button', { name: `Let ${name} in` }).click(soon);
  await expect(page).toHaveURL(CRAWL_URL, soon);
  await page.getByRole('tab', { name: 'Crew' }).click();
  return { context, page, problems };
}

// The sheet is a dialog to the browser, and the focus is inside it.
async function sheetIsOpen(page: Page, name: string) {
  const sheet = page.getByRole('dialog', { name });
  await expect(sheet).toBeVisible();
  await expect
    .poll(() => sheet.evaluate((dialog) => dialog.contains(document.activeElement)))
    .toBe(true);
  return sheet;
}

test('the plus sheet is a dialog: the focus goes in, stays in, and comes back', async ({
  page,
}) => {
  await page.goto('/crawls');
  const plus = page.getByRole('button', { name: 'Crawl!' });
  await plus.focus();
  await page.keyboard.press('Enter');
  const sheet = await sheetIsOpen(page, 'Start or join a crawl');
  await expect(sheet).toHaveAttribute('aria-modal', 'true');

  // Tab goes round the sheet's rows and never to the screen beneath.
  const focused = () =>
    page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? null);
  const seen: (string | null)[] = [];
  for (let press = 0; press < 5; press++) {
    await page.keyboard.press('Tab');
    seen.push(await focused());
    expect(await sheet.evaluate((dialog) => dialog.contains(document.activeElement))).toBe(true);
  }
  expect(seen).toEqual([
    'Start a crawl',
    'Plan a crawl',
    'Join a crawl',
    'Start a crawl',
    'Plan a crawl',
  ]);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  expect(await focused()).toBe('Join a crawl');

  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(plus).toBeFocused();
});

test("a member's sheet loaded by its address closes to the Crew tab", async ({
  page,
  browser,
  baseURL,
}) => {
  test.skip(!(await fixturesOn(browser, baseURL)), 'this build has no fixtures');
  // The crawl's first tab is beneath a sheet that was loaded directly, and Crew is where it
  // belongs. The fixture is still named in the address it closes to.
  await page.goto(`/crawl/${FIXTURE_CRAWL_ID}/member/${FIXTURE_MEMBER_ID}?fixture=crew-admin`);
  const sheet = await sheetIsOpen(page, 'Bor');
  await expect(sheet.getByRole('button', { name: 'Make admin' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/crawl/${FIXTURE_CRAWL_ID}/crew\\?fixture=crew-admin$`));
  await expect(page.getByText('Members · 3', { exact: true })).toBeVisible();
  // A click beside the sheet closes it too, and the focus is back on the row.
  const row = page.getByRole('button', { name: 'Cita', exact: true });
  await row.click();
  await sheetIsOpen(page, 'Cita');
  await page.mouse.click(10, 10);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(row).toBeFocused();
});

test('an admin makes a member an admin, who removes another; then stops being one', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);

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
  await members(page, 1);
  // The only member's own row is no button.
  await expect(page.getByRole('button', { name: 'Ana', exact: true })).toHaveCount(0);

  const bor = await joins(browser, baseURL, page, code, 'Bor');
  const cita = await joins(browser, baseURL, page, code, 'Cita');
  try {
    await members(page, 3);
    await members(bor.page, 3);
    // A plain member has no row that is a button, and no admin's rows in Crawl settings.
    await expect(bor.page.getByText('Cita', { exact: true })).toBeVisible();
    await expect(bor.page.getByRole('button', { name: 'Cita', exact: true })).toHaveCount(0);
    await expect(bor.page.getByRole('button', { name: 'Ana', exact: true })).toHaveCount(0);

    // Ana opens Bor's sheet and makes him an admin, by the keyboard alone.
    const borsRow = page.getByRole('button', { name: 'Bor', exact: true });
    await borsRow.focus();
    await page.keyboard.press('Enter');
    const sheet = await sheetIsOpen(page, 'Bor');
    // Escape closes it, and the focus is back on the row.
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(borsRow).toBeFocused();
    await page.keyboard.press('Enter');
    await sheetIsOpen(page, 'Bor');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Make admin' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Make Bor an admin?', { exact: true })).toBeVisible();
    // The question replaced the rows: the focus is still in the sheet, and Tab finds its buttons.
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Make admin' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0, soon);
    await expect(page.getByText('Admin', { exact: true })).toHaveCount(2);
    // Nothing touches another admin: his row is no button any more.
    await expect(page.getByRole('button', { name: 'Bor', exact: true })).toHaveCount(0);

    // Bor's device hears of it by itself: the label, and Cita's row is a button now.
    await expect(bor.page.getByText('Admin', { exact: true })).toHaveCount(2, soon);
    const citasRow = bor.page.getByRole('button', { name: 'Cita', exact: true });
    await expect(citasRow).toBeVisible();

    // Bor removes Cita. He is asked first.
    await citasRow.click();
    await bor.page.getByRole('button', { name: 'Remove from the crawl' }).click();
    await expect(bor.page.getByText('Remove Cita from the crawl?', { exact: true })).toBeVisible();
    await bor.page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await bor.page.getByRole('button', { name: 'Remove from the crawl' }).click();
    await expect(bor.page.getByText('Remove Cita from the crawl?', { exact: true })).toBeVisible();
    await bor.page.getByRole('button', { name: 'Remove from the crawl' }).click();
    await expect(bor.page.getByRole('dialog')).toHaveCount(0, soon);
    await members(bor.page, 2);
    await members(page, 2);

    // Cita's crawl closes under her, and Crawls says why.
    await expect(cita.page).toHaveURL(/\/crawls$/, soon);
    await expect(
      cita.page.getByText('You were removed from this crawl', { exact: true }),
    ).toBeVisible();

    // Ana stops being an admin. She is asked first, and then has a plain member's settings.
    await page.getByRole('button', { name: 'Crawl settings' }).click();
    await page.getByRole('button', { name: 'Stop being an admin' }).click();
    await expect(page.getByText('Stop being an admin?', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Stop being an admin' }).click();
    await expect(page.getByText('Only an admin can change these.', { exact: true })).toBeVisible(
      soon,
    );
    await expect(page.getByRole('button', { name: 'Stop being an admin' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'End the crawl' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Leave the crawl' })).toBeVisible();

    // Bor is the only admin now: his row says so, and is off.
    await expect(bor.page.getByText('Admin', { exact: true })).toHaveCount(1, soon);
    await bor.page.getByRole('button', { name: 'Crawl settings' }).click();
    await expect(bor.page.getByText('You are the only admin', { exact: true })).toBeVisible();
    await expect(bor.page.getByRole('button', { name: 'Stop being an admin' })).toBeDisabled();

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
