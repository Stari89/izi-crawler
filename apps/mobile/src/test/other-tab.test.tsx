import { act } from '@testing-library/react-native';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import path from 'node:path';

import { createLocksTabHold, type Held, type TabHold } from '@/data/app/tab-hold';
import { createFakeBrowser, type FakeBrowser, type FakeTab } from '@/data/app/testing/fake-locks';

import { renderApp } from './render-app';

// The web's rule, one tab at a time, on the screens. The app gets the browser's locks from
// browserTabHold(); here they are the test's. The other tabs are not apps: each takes the data the way
// an app does, and lets its files go when it loses.

const MESSAGE = 'Izi Crawler is open in another tab';
let browser: FakeBrowser;
let mockLocks: FakeTab | null = null;
jest.mock('@/data/app/tab-hold', () => {
  const actual = jest.requireActual('@/data/app/tab-hold') as typeof import('@/data/app/tab-hold');
  return {
    ...actual,
    browserTabHold: () => (mockLocks ? actual.createLocksTabHold(mockLocks) : null),
  };
});

// A touch device's page, for the tests at the end: null is a desktop's, which says nothing.
type Page = { isHidden: boolean; listeners: Set<() => void> };
let mockPage: Page | null = null;
jest.mock('@/data/app/page-visibility', () => ({
  browserPageVisibility: () => {
    const page = mockPage;
    if (!page) return null;
    return {
      isHidden: () => page.isHidden,
      onChange(listener: () => void) {
        page.listeners.add(listener);
        return () => void page.listeners.delete(listener);
      },
    };
  },
}));

function setHidden(isHidden: boolean): void {
  mockPage!.isHidden = isHidden;
  for (const listener of [...mockPage!.listeners]) listener();
}

beforeEach(() => {
  browser = createFakeBrowser();
  mockLocks = browser.tab();
});

afterEach(() => {
  mockLocks = null;
  mockPage = null;
});

const otherTab = (): TabHold => createLocksTabHold(browser.tab());

async function opens(tab: TabHold): Promise<Held> {
  const held = (await tab.take())!;
  void held.lost.then(() => held.release());
  return held;
}

const nameField = () => screen.getByLabelText('Your name');

test('the tab that lost says so, and "Use it here" comes back to the screen it was on', async () => {
  const app = await renderApp('/profile');
  await screen.findByText('No name yet');

  await act(async () => void (await opens(otherTab())));
  expect(await screen.findByRole('header', { name: MESSAGE })).toBeTruthy();
  expect(screen.getByTestId('data-cover')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: 'Use it here' }));
  await waitFor(() => expect(screen.queryByTestId('data-cover')).toBeNull());
  expect(screen.queryByText(MESSAGE)).toBeNull();
  expect(app.getPathname()).toBe('/profile');
  expect(screen.getByText('No name yet')).toBeTruthy();
});

test('what was typed before the tab lost is still in the field, and can be saved after', async () => {
  await renderApp('/profile');
  await screen.findByText('No name yet');
  await fireEvent.changeText(nameField(), 'Ana');

  await act(async () => void (await opens(otherTab())));
  await screen.findByText(MESSAGE);
  await fireEvent.press(screen.getByRole('button', { name: 'Use it here' }));
  await waitFor(() => expect(screen.queryByTestId('data-cover')).toBeNull());
  expect(nameField().props.value).toBe('Ana');

  await fireEvent(nameField(), 'blur');
  await waitFor(() => expect(screen.getByTestId('profile-name')).toHaveTextContent('Ana'));
});

test('the tab comes back by itself when the other tab is closed', async () => {
  const app = await renderApp('/profile');
  await screen.findByText('No name yet');
  const held = await act(async () => opens(otherTab()));
  await screen.findByText(MESSAGE);

  // The other tab is closed: the browser lets its locks go.
  await act(async () => held.release());
  await waitFor(() => expect(screen.queryByTestId('data-cover')).toBeNull());
  expect(app.getPathname()).toBe('/profile');
  expect(screen.getByText('No name yet')).toBeTruthy();
});

test('a tab that never had the data shows the message alone, and opens on "Use it here"', async () => {
  // An older tab has the data and is busy: it does not let its files go yet.
  const older = (await otherTab().take())!;
  void older.lost.then(() => undefined);
  const app = await renderRouter(path.join(__dirname, '..', 'app'), { initialUrl: '/profile' });
  await older.lost;
  // A third tab opens while this one still waits for the older one.
  const newest = otherTab().take();
  expect(await screen.findByRole('header', { name: MESSAGE })).toBeTruthy();
  older.release();
  const held = (await newest)!;
  void held.lost.then(() => held.release());
  // Nothing was ever open here: there is no screen beneath, and no cover over one.
  expect(screen.queryByTestId('data-cover')).toBeNull();
  expect(screen.queryByText('Delete my data')).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: 'Use it here' }));
  expect(await screen.findByText('No name yet')).toBeTruthy();
  expect(app.getPathname()).toBe('/profile');
  expect(screen.queryByText(MESSAGE)).toBeNull();
});

test('a page whose first open waits on a busy tab says so, with nothing to press, until it opens', async () => {
  // An older tab has the data and is busy: it does not let its files go for a while.
  const older = (await otherTab().take())!;
  const app = await renderRouter(path.join(__dirname, '..', 'app'), { initialUrl: '/profile' });
  await older.lost;
  expect(screen.queryByText('Waiting for another tab')).toBeNull();

  // After three seconds of waiting.
  expect(
    await screen.findByRole('header', { name: 'Waiting for another tab' }, { timeout: 5000 }),
  ).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByText(MESSAGE)).toBeNull();

  await act(async () => older.release());
  expect(await screen.findByText('No name yet')).toBeTruthy();
  expect(screen.queryByText('Waiting for another tab')).toBeNull();
  expect(app.getPathname()).toBe('/profile');
}, 15000);

describe('on a touch device', () => {
  beforeEach(() => {
    mockPage = { isHidden: false, listeners: new Set() };
  });

  test('a tab that was hidden comes back to the screen it was on, with what was typed, and never says "open in another tab"', async () => {
    const app = await renderApp('/profile');
    await screen.findByText('No name yet');
    await fireEvent.changeText(nameField(), 'Ana');

    // The person goes to another tab: this one lets go of the data, under the cover.
    await act(async () => setHidden(true));
    await waitFor(() => expect(screen.getByTestId('data-cover')).toBeTruthy());
    await waitFor(() => expect(browser.holderOf('izi-data-files')).toBeNull());
    expect(browser.holderOf('izi-data-tab')).toBeNull();
    expect(screen.queryByText(MESSAGE)).toBeNull();

    // The other tab has the app meanwhile, and is hidden in its turn.
    const held = await act(async () => opens(otherTab()));
    await act(async () => held.release());

    await act(async () => setHidden(false));
    await waitFor(() => expect(screen.queryByTestId('data-cover')).toBeNull());
    expect(screen.queryByText(MESSAGE)).toBeNull();
    expect(app.getPathname()).toBe('/profile');
    expect(nameField().props.value).toBe('Ana');
    await fireEvent(nameField(), 'blur');
    await waitFor(() => expect(screen.getByTestId('profile-name')).toHaveTextContent('Ana'));
  });

  test('a tab that is shown while another tab in front has the app says so, and takes nothing', async () => {
    await renderApp('/profile');
    await screen.findByText('No name yet');
    await act(async () => setHidden(true));
    await waitFor(() => expect(browser.holderOf('izi-data-files')).toBeNull());
    // The other tab stays in front (a tablet's second window): it keeps the data.
    const other = otherTab();
    const held = await act(async () => opens(other));
    let isTaken = false;
    void held.lost.then(() => (isTaken = true));

    await act(async () => setHidden(false));
    expect(await screen.findByRole('header', { name: MESSAGE }, { timeout: 5000 })).toBeTruthy();
    expect(isTaken).toBe(false);

    await fireEvent.press(screen.getByRole('button', { name: 'Use it here' }));
    await waitFor(() => expect(screen.queryByTestId('data-cover')).toBeNull());
    expect(isTaken).toBe(true);
  }, 15000);
});
