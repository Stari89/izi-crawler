import type { BrowserContext, Page } from '@playwright/test';

import { resolveApiUrl } from '../src/api/api-url';

import { fixturesOn } from './fixtures-on';
import { expect, test } from './problems';

// One browser tab has the app's data at a time, and the newest tab wins. The pages of one test
// share a browser profile, as the tabs of one window do.

const ELSEWHERE = 'Izi Crawler is open in another tab';

const elsewhere = (page: Page) => page.getByRole('heading', { name: ELSEWHERE });
const useItHere = (page: Page) => page.getByRole('button', { name: 'Use it here' });
const openLine = (page: Page) => page.getByText(/^Open: /);
const counter = (page: Page) => page.getByText(/^Counter: \d+$/);
const nameField = (page: Page) => page.getByLabel('Your name');

// A second or third tab, with the same watch for page errors and console errors and warnings
// that the test's own page has. Its list is checked by `noProblems`.
const watched = new Map<Page, Promise<string>[]>();

async function newTab(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  const pending: Promise<string>[] = [];
  watched.set(page, pending);
  page.on('pageerror', (error) => pending.push(Promise.resolve(`pageerror: ${error.message}`)));
  page.on('console', (message) => {
    if (message.type() !== 'error' && message.type() !== 'warning') return;
    pending.push(
      Promise.all(message.args().map((arg) => arg.jsonValue().catch(() => '?'))).then(
        (args) => `console ${message.type()}: ${args.length ? args.join(' ') : message.text()}`,
      ),
    );
  });
  return page;
}

async function noProblems(...pages: Page[]): Promise<void> {
  for (const page of pages) expect(await Promise.all(watched.get(page) ?? [])).toEqual([]);
}

// Tells a page that it is hidden or shown, the way the browser does when the person changes
// tabs. Playwright keeps every page visible and frozen by nothing, so this is as far as a test
// can go: what a real phone does to a hidden tab is checked by hand.
async function setHidden(page: Page, isHidden: boolean): Promise<void> {
  await page.evaluate(
    (state) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      document.dispatchEvent(new Event('visibilitychange'));
    },
    isHidden ? 'hidden' : 'visible',
  );
}

// The app's locks that some tab of the site holds, as the browser itself lists them.
const heldLocks = (page: Page) =>
  page.evaluate(async () =>
    ((await navigator.locks.query()).held ?? [])
      .map((lock) => lock.name ?? '')
      .filter((name) => name.startsWith('izi-data-'))
      .sort(),
  );

// Playwright's WebKit on Windows has no file storage for a site at all, so the database opens
// in no tab there. The tabs' rule itself still runs, and has its own test at the end.
async function hasFileStorage(page: Page): Promise<boolean> {
  await page.goto('/dev/database');
  const has = await page.evaluate(() =>
    navigator.storage.getDirectory().then(
      () => true,
      () => false,
    ),
  );
  // The test loads its own page next. Let this one finish opening first: a page that is left
  // while its SQLite worker still loads logs that as an error in Firefox.
  if (has) await expect(openLine(page)).toBeVisible();
  return has;
}

test.describe('with the database', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!(await hasFileStorage(page)), 'this browser has no file storage here');
  });

  test('a second tab takes the app over with its data, and the first says so', async ({
    page,
    context,
  }) => {
    await page.goto('/dev/database');
    await expect(openLine(page)).toBeVisible();
    const before = Number((await counter(page).textContent())!.replace('Counter: ', ''));
    await page.getByRole('button', { name: 'Add one' }).click();
    await expect(page.getByText(`Counter: ${before + 1}`, { exact: true })).toBeVisible();

    const second = await newTab(context);
    await second.goto('/dev/database');
    await expect(openLine(second)).toBeVisible();
    await expect(second.getByText(`Counter: ${before + 1}`, { exact: true })).toBeVisible();

    await expect(elsewhere(page)).toBeVisible();
    await expect(useItHere(page)).toBeVisible();
    await expect(page.getByText('could not open its data', { exact: false })).toHaveCount(0);
    await expect(second.getByText(ELSEWHERE)).toHaveCount(0);
    await noProblems(second);
  });

  test('"Use it here" takes the app back, on the screen the tab was on, and the other tab says so', async ({
    page,
    context,
  }) => {
    await page.goto('/dev/database');
    await expect(openLine(page)).toBeVisible();
    const second = await newTab(context);
    await second.goto('/crawls');
    await expect(second.getByRole('heading', { name: 'Crawls', exact: true })).toBeVisible();
    await expect(elsewhere(page)).toBeVisible();

    await useItHere(page).click();
    await expect(elsewhere(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/dev\/database$/);
    await expect(openLine(page)).toBeVisible();
    // It works, not only shows: a write, and the live query that follows it.
    const before = Number((await counter(page).textContent())!.replace('Counter: ', ''));
    await page.getByRole('button', { name: 'Add one' }).click();
    await expect(page.getByText(`Counter: ${before + 1}`, { exact: true })).toBeVisible();

    await expect(elsewhere(second)).toBeVisible();
    // And back once more: the second tab has what the first wrote meanwhile.
    await useItHere(second).click();
    await expect(second.getByRole('heading', { name: 'Crawls', exact: true })).toBeVisible();
    await expect(elsewhere(page)).toBeVisible();
    await second.goto('/dev/database');
    await expect(second.getByText(`Counter: ${before + 1}`, { exact: true })).toBeVisible();
    await noProblems(second);
  });

  test('of three tabs only the newest has the app, and any of them can take it', async ({
    page,
    context,
  }) => {
    await page.goto('/dev/database');
    await expect(openLine(page)).toBeVisible();
    const second = await newTab(context);
    await second.goto('/dev/database');
    await expect(openLine(second)).toBeVisible();
    const third = await newTab(context);
    await third.goto('/dev/database');
    await expect(openLine(third)).toBeVisible();
    await expect(elsewhere(page)).toBeVisible();
    await expect(elsewhere(second)).toBeVisible();

    await useItHere(page).click();
    await expect(openLine(page)).toBeVisible();
    await expect(elsewhere(page)).toHaveCount(0);
    await expect(elsewhere(third)).toBeVisible();
    await expect(elsewhere(second)).toBeVisible();
    await noProblems(second, third);
  });

  test('tabs that open at the same moment end with one app between them', async ({
    page,
    context,
  }) => {
    const second = await newTab(context);
    const third = await newTab(context);
    const pages = [page, second, third];
    await Promise.all(pages.map((tab) => tab.goto('/dev/database')));
    await expect
      .poll(async () => {
        const states = await Promise.all(
          pages.map(async (tab) =>
            (await openLine(tab).isVisible())
              ? 'open'
              : (await elsewhere(tab).isVisible())
                ? 'elsewhere'
                : 'neither',
          ),
        );
        return states.sort().join(' ');
      })
      .toBe('elsewhere elsewhere open');
    await noProblems(second, third);
  });

  test('reloading the tab that lost takes the app back', async ({ page, context }) => {
    await page.goto('/dev/database');
    await expect(openLine(page)).toBeVisible();
    const second = await newTab(context);
    await second.goto('/dev/database');
    await expect(openLine(second)).toBeVisible();
    await expect(elsewhere(page)).toBeVisible();

    await page.reload();
    await expect(openLine(page)).toBeVisible();
    await expect(elsewhere(second)).toBeVisible();
    await noProblems(second);
  });

  test('when the newest tab is closed, the tab that lost comes back by itself', async ({
    page,
    context,
  }) => {
    await page.goto('/profile');
    await expect(page.getByText('No name yet', { exact: true })).toBeVisible();
    const second = await newTab(context);
    await second.goto('/dev/database');
    await expect(openLine(second)).toBeVisible();
    await expect(elsewhere(page)).toBeVisible();

    await noProblems(second);
    await second.close();
    await expect(elsewhere(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/profile$/);
    await expect(page.getByText('No name yet', { exact: true })).toBeVisible();
    await expect(nameField(page)).toBeEditable();
  });

  test('the tab that lost offers nothing but "Use it here": not to the keyboard, not to a screen reader', async ({
    page,
    context,
  }) => {
    await page.goto('/profile');
    await expect(page.getByText('No name yet', { exact: true })).toBeVisible();
    await nameField(page).fill('Typed and not saved');
    const second = await newTab(context);
    await second.goto('/dev/database');
    await expect(openLine(second)).toBeVisible();
    await expect(elsewhere(page)).toBeVisible();

    // Only visible, reachable elements have a role for these queries.
    await expect(page.getByRole('button')).toHaveCount(1);
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await expect(page.getByRole('link')).toHaveCount(0);
    await expect(page.getByRole('heading')).toHaveCount(1);
    // The keyboard goes round and never leaves the one button.
    const focused: string[] = [];
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Tab');
      focused.push(
        await page.evaluate(() => {
          const element = document.activeElement;
          return element && element !== document.body ? (element.textContent ?? '') : '';
        }),
      );
    }
    expect(focused.filter((text) => text !== '' && text !== 'Use it here')).toEqual([]);
    expect(focused).toContain('Use it here');

    // What was typed is there again when the tab has the app back.
    await useItHere(page).focus();
    await page.keyboard.press('Enter');
    await expect(elsewhere(page)).toHaveCount(0);
    await expect(nameField(page)).toHaveValue('Typed and not saved');
    await noProblems(second);
  });

  test('the browser back button does not take the app back', async ({ page, context }) => {
    await page.goto('/crawls');
    await page.getByRole('button', { name: 'Profile' }).click();
    await expect(page).toHaveURL(/\/profile$/);
    const second = await newTab(context);
    await second.goto('/dev/database');
    await expect(openLine(second)).toBeVisible();
    await expect(elsewhere(page)).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/crawls$/);
    await expect(elsewhere(page)).toBeVisible();
    await expect(openLine(second)).toBeVisible();
    await expect(elsewhere(second)).toHaveCount(0);

    await useItHere(page).click();
    await expect(page.getByRole('heading', { name: 'Crawls', exact: true })).toBeVisible();
    await noProblems(second);
  });

  test('what the first tab had not sent is sent by the second, and the first asks the server nothing more', async ({
    page,
    context,
    baseURL,
  }) => {
    const api = resolveApiUrl(undefined, undefined, new URL(baseURL!).hostname)!;
    const nothingWaiting = (tab: Page) => tab.getByText('Nothing waiting', { exact: true });
    // The first tab registers, stops its sync, and then sets a name: the name waits.
    await page.goto('/dev/sync');
    await page.getByRole('button', { name: 'Start the sync' }).click();
    await expect(page.getByText(/^Identity: [0-9a-f]{8}, registered$/)).toBeVisible();
    await page.getByRole('button', { name: 'Stop the sync' }).click();
    await expect(page.getByText('Sync: stopped here', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Set the name' }).click();
    await expect(page.getByText('set-name', { exact: false }).first()).toBeVisible();
    await expect(nothingWaiting(page)).toHaveCount(0);

    const second = await newTab(context);
    await second.goto('/dev/sync');
    await expect(second.getByText(/^Identity: [0-9a-f]{8}, registered$/)).toBeVisible();
    await expect(nothingWaiting(second)).toBeVisible();

    await expect(elsewhere(page)).toBeVisible();
    const later: string[] = [];
    page.on('request', (request) => {
      if (request.url().startsWith(api)) later.push(`${request.method()} ${request.url()}`);
    });
    await second.getByRole('button', { name: 'Sync now' }).click();
    await page.waitForTimeout(3000);
    expect(later).toEqual([]);

    // Back in the first tab, on the same screen, with what the second tab did.
    await useItHere(page).click();
    await expect(page).toHaveURL(/\/dev\/sync$/);
    await expect(nothingWaiting(page)).toBeVisible();
    await expect(elsewhere(second)).toBeVisible();

    // Leave the server as it was.
    await page.goto('/profile');
    await page.getByRole('button', { name: 'Delete my data' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByText('No name yet', { exact: true })).toBeVisible();
    await noProblems(second);
  });

  test('a tab on a fixture and a tab on the real app take it from each other', async ({
    page,
    context,
    browser,
    baseURL,
  }) => {
    test.skip(!(await fixturesOn(browser, baseURL)), 'this build has no fixtures');
    await page.goto('/dev/database?fixture=counter');
    await expect(page.getByText('Counter: 41', { exact: true })).toBeVisible();
    const second = await newTab(context);
    await second.goto('/dev/database');
    await expect(second.getByText('Fixture: none', { exact: true })).toBeVisible();
    await expect(elsewhere(page)).toBeVisible();

    await useItHere(page).click();
    await expect(page.getByText('Fixture: counter', { exact: true })).toBeVisible();
    await expect(page.getByText('Counter: 41', { exact: true })).toBeVisible();
    await expect(elsewhere(second)).toBeVisible();
    await noProblems(second);
  });

  test('a tab that waits for a busy tab says so, and opens when that tab lets go', async ({
    page,
    context,
    browserName,
  }) => {
    // Playwright's Firefox runs the tabs of one site in one process: a stuck tab stalls the
    // other one too, so the other never gets to wait.
    test.skip(browserName !== 'chromium', 'only Chromium keeps a second tab running here');
    await page.goto('/dev/database');
    await expect(openLine(page)).toBeVisible();
    // The first tab is stuck for a while: it runs nothing, so it cannot close its database.
    const stuck = page.evaluate(() => {
      const end = Date.now() + 7000;
      while (Date.now() < end);
    });

    const second = await newTab(context);
    await second.goto('/dev/database');
    await expect(second.getByRole('heading', { name: 'Waiting for another tab' })).toBeVisible({
      timeout: 6000,
    });
    await expect(second.getByRole('button')).toHaveCount(0);
    await expect(openLine(second)).toHaveCount(0);

    await stuck;
    await expect(openLine(second)).toBeVisible();
    await expect(second.getByText('Waiting for another tab')).toHaveCount(0);
    await expect(elsewhere(page)).toBeVisible();
    await noProblems(second);
  });

  test('a desktop tab that is hidden keeps the app: only a touch device lets go', async ({
    page,
  }) => {
    await page.goto('/dev/database');
    await expect(openLine(page)).toBeVisible();
    const before = Number((await counter(page).textContent())!.replace('Counter: ', ''));
    await setHidden(page, true);
    // It still has its database: a write goes through, with no cover over the screen.
    await page.getByRole('button', { name: 'Add one' }).click();
    await expect(page.getByText(`Counter: ${before + 1}`, { exact: true })).toBeVisible();
    expect(await heldLocks(page)).toEqual(['izi-data-files', 'izi-data-tab']);
    await expect(page.getByTestId('data-cover')).toHaveCount(0);
  });

  // A phone's or a tablet's browser freezes a tab soon after it is hidden, so there a tab
  // lets go of the data when it is hidden and takes it back when it is shown.
  test.describe('on a touch device', () => {
    test.use({ hasTouch: true });

    test('a hidden tab lets go, the next tab has what was written just before, and each tab gets the app back when it is shown', async ({
      page,
      context,
    }) => {
      await page.goto('/dev/database');
      await expect(openLine(page)).toBeVisible();
      const before = Number((await counter(page).textContent())!.replace('Counter: ', ''));
      // The write is still on its way when the person changes tabs.
      await page.getByRole('button', { name: 'Add one' }).click();
      await setHidden(page, true);
      await expect.poll(() => heldLocks(page)).toEqual([]);
      await expect(page.getByTestId('data-cover')).toBeVisible();
      await expect(elsewhere(page)).toHaveCount(0);

      const second = await newTab(context);
      await second.goto('/dev/database');
      await expect(openLine(second)).toBeVisible();
      await expect(second.getByText(`Counter: ${before + 1}`, { exact: true })).toBeVisible();
      await expect(elsewhere(page)).toHaveCount(0);

      // Back to the first tab.
      await setHidden(second, true);
      await setHidden(page, false);
      await expect(page.getByTestId('data-cover')).toHaveCount(0);
      await expect(page).toHaveURL(/\/dev\/database$/);
      await expect(openLine(page)).toBeVisible();
      await expect(page.getByText(`Counter: ${before + 1}`, { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Add one' }).click();
      await expect(page.getByText(`Counter: ${before + 2}`, { exact: true })).toBeVisible();
      await expect(elsewhere(page)).toHaveCount(0);
      await expect(elsewhere(second)).toHaveCount(0);

      // And to the second, the events in the other order: it waits for the first to let go.
      await setHidden(second, false);
      await setHidden(page, true);
      await expect(second.getByText(`Counter: ${before + 2}`, { exact: true })).toBeVisible();
      await expect(elsewhere(second)).toHaveCount(0);
      await expect(elsewhere(page)).toHaveCount(0);
      await noProblems(second);
    });

    test('a tab that is shown while the other is in front takes nothing: it says where the app is', async ({
      page,
      context,
    }) => {
      // A tablet with two windows side by side.
      await page.goto('/dev/database');
      await expect(openLine(page)).toBeVisible();
      await setHidden(page, true);
      await expect.poll(() => heldLocks(page)).toEqual([]);
      const second = await newTab(context);
      await second.goto('/dev/database');
      await expect(openLine(second)).toBeVisible();

      await setHidden(page, false);
      await expect(elsewhere(page)).toBeVisible();
      await expect(openLine(second)).toBeVisible();
      await expect(elsewhere(second)).toHaveCount(0);
      await second.getByRole('button', { name: 'Add one' }).click();
      await expect(openLine(second)).toBeVisible();

      // When the tab in front is hidden, the one that waits gets the app by itself.
      await setHidden(second, true);
      await expect(openLine(page)).toBeVisible();
      await expect(elsewhere(page)).toHaveCount(0);
      await noProblems(second);
    });

    test('a page that is left lets go, and takes the app back when the browser comes back to it', async ({
      page,
    }) => {
      await page.goto('/dev/database');
      await expect(openLine(page)).toBeVisible();
      await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
      await expect.poll(() => heldLocks(page)).toEqual([]);
      await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
      await expect(page.getByTestId('data-cover')).toHaveCount(0);
      await expect(openLine(page)).toBeVisible();
      expect(await heldLocks(page)).toEqual(['izi-data-files', 'izi-data-tab']);
    });

    test('a new tab gets the app from a hidden tab that runs nothing any more', async ({
      page,
      context,
      browserName,
    }) => {
      // Playwright's Firefox runs the tabs of one site in one process: a stuck tab stalls the
      // other one too.
      test.skip(browserName !== 'chromium', 'only Chromium keeps a second tab running here');
      await page.goto('/dev/database');
      await expect(openLine(page)).toBeVisible();
      await setHidden(page, true);
      await expect.poll(() => heldLocks(page)).toEqual([]);
      // From here the first tab runs nothing for a while, as a tab in the background of a
      // phone: the second needs nothing more of it. This shows only that: a tab that is
      // frozen before it has let go cannot be made here, and is checked by hand on a phone.
      const stuck = page.evaluate(() => {
        const end = Date.now() + 8000;
        while (Date.now() < end);
      });

      const second = await newTab(context);
      await second.goto('/dev/database');
      // Within the time the first tab is stuck for.
      await expect(openLine(second)).toBeVisible();
      await expect(second.getByText('Waiting for another tab')).toHaveCount(0);
      await stuck;
      await noProblems(second);
    });
  });

  test('saving a name asks the browser to keep the data, and Dev → Database says whether it does', async ({
    page,
  }) => {
    // Counts the calls and passes each one on to the browser, whose answer stands: nothing is
    // replaced. A browser that says no without asking the person shows no other sign of a call.
    await page.addInitScript(() => {
      const asked = { count: 0 };
      (window as unknown as { __asked: typeof asked }).__asked = asked;
      const persist = navigator.storage.persist.bind(navigator.storage);
      navigator.storage.persist = () => {
        asked.count += 1;
        return persist();
      };
    });
    const askedCount = () =>
      page.evaluate(() => (window as unknown as { __asked: { count: number } }).__asked.count);

    await page.goto('/profile');
    await expect(page.getByText('No name yet', { exact: true })).toBeVisible();
    // Opening the app asks nothing: a browser that asks the person would do so out of nowhere.
    expect(await askedCount()).toBe(0);
    await nameField(page).fill('Keeper');
    await nameField(page).blur();
    await expect(page.getByTestId('profile-name')).toHaveText('Keeper');
    expect(await askedCount()).toBe(1);

    await page.getByRole('button', { name: 'Delete my data' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByText('No name yet', { exact: true })).toBeVisible();

    await page.goto('/dev/database');
    await expect(
      page.getByText(/^Site data: (kept by the browser|the browser may delete it)$/),
    ).toBeVisible();
  });
});

test('without file storage the tabs still take turns', async ({ page, context }) => {
  test.skip(await hasFileStorage(page), 'only for a browser with no file storage here');
  // No database opens in this browser, so the tab that has the data shows that problem, and
  // the tab that lost shows where the app is.
  const problem = (tab: Page) => tab.getByText('could not open its data', { exact: false });
  await expect(problem(page)).toBeVisible();

  const second = await newTab(context);
  await second.goto('/dev/database');
  await expect(problem(second)).toBeVisible();
  await expect(elsewhere(page)).toBeVisible();
  await expect(problem(page)).toHaveCount(0);

  await useItHere(page).click();
  await expect(problem(page)).toBeVisible();
  await expect(elsewhere(second)).toBeVisible();

  const third = await newTab(context);
  await third.goto('/dev/database');
  await expect(problem(third)).toBeVisible();
  await expect(elsewhere(page)).toBeVisible();
  await expect(elsewhere(second)).toBeVisible();

  // Closing the newest gives the data to one of the two that wait.
  await noProblems(third);
  await third.close();
  await expect
    .poll(async () => {
      const states = await Promise.all(
        [page, second].map(async (tab) => ((await problem(tab).isVisible()) ? 'has it' : 'waits')),
      );
      return states.sort().join(', ');
    })
    .toBe('has it, waits');
  await noProblems(second);
});

test.describe('on a touch device without file storage', () => {
  test.use({ hasTouch: true });

  test('a hidden tab still lets go, and a shown one takes', async ({ page, context }) => {
    test.skip(await hasFileStorage(page), 'only for a browser with no file storage here');
    const problem = (tab: Page) => tab.getByText('could not open its data', { exact: false });
    await expect(problem(page)).toBeVisible();
    await setHidden(page, true);
    await expect.poll(() => heldLocks(page)).toEqual([]);

    const second = await newTab(context);
    await second.goto('/dev/database');
    await expect(problem(second)).toBeVisible();
    await expect(elsewhere(page)).toHaveCount(0);

    await setHidden(second, true);
    await setHidden(page, false);
    await expect(problem(page)).toBeVisible();
    await expect.poll(() => heldLocks(page)).toEqual(['izi-data-files', 'izi-data-tab']);
    await expect(elsewhere(page)).toHaveCount(0);
    await expect(elsewhere(second)).toHaveCount(0);
    await noProblems(second);
  });
});
