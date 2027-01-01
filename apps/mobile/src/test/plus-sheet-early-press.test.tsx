import { act, waitFor } from '@testing-library/react-native';
import { fireEvent, screen } from 'expo-router/testing-library';

import { sharedAppData } from '@/data/app/shared-app-data';
import type { MyJoinRequest } from '@/data/join-requests';
import { setName } from '@/data/me';
import * as startCrawlNavigation from '@/navigation/start-crawl';

import { renderApp } from './render-app';

// The sheet draws its rows before the database has answered. The answer about the person's own
// request is held back here, so a press can land in that moment, as it did once in CI.
type Answer = MyJoinRequest | null | undefined;
const mockHeld: { answer: Answer; listeners: Set<() => void> } = {
  answer: undefined,
  listeners: new Set(),
};

function answerWith(answer: Answer): void {
  mockHeld.answer = answer;
  for (const listener of mockHeld.listeners) listener();
}

jest.mock('@/data/join-requests', () => ({
  ...jest.requireActual('@/data/join-requests'),
  useMyJoinRequest: () =>
    jest.requireActual<typeof import('react')>('react').useSyncExternalStore(
      (listener: () => void) => {
        mockHeld.listeners.add(listener);
        return () => mockHeld.listeners.delete(listener);
      },
      () => mockHeld.answer,
    ),
}));

beforeEach(() => {
  mockHeld.answer = undefined;
});

afterEach(() => {
  jest.restoreAllMocks();
});

const appDatabase = () =>
  sharedAppData(() => {
    throw new Error('the app is not rendered');
  }).database;

/** The sheet, open over Crawls for a person with a name, with a press made before its data. */
async function pressedEarlyWithAName() {
  const app = await renderApp('/crawls');
  await act(async () => setName(appDatabase(), 'Ana'));
  await fireEvent.press(screen.getByRole('button', { name: 'Crawl!' }));
  await fireEvent.press(screen.getByText('Right now, one tap'));
  expect(app.getPathname()).toBe('/new');
  return app;
}

const waiting: MyJoinRequest = {
  id: '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b',
  crawlId: '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c',
  code: 'ABCDEF',
  crawlName: null,
  crawlStartedAt: '2027-01-01T10:00:00.000Z',
  startedByName: 'Ana',
  memberCount: 1,
  answeredBy: 'admins',
  status: 'waiting',
  askedAt: '2027-01-01T10:01:00.000Z',
  inCrawl: false,
};

test('a press on "Start a crawl" before the data is read is kept, and acted on when it is', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByRole('button', { name: 'Crawl!' }));
  expect(app.getPathname()).toBe('/new');

  await fireEvent.press(screen.getByText('Right now, one tap'));
  // Nothing says yet what the press leads to.
  expect(app.getPathname()).toBe('/new');

  await act(async () => answerWith(null));
  // No name yet: "Who are you?" comes first, in place of the sheet.
  await waitFor(() => expect(app.getPathname()).toBe('/who'));
});

test('a press kept from before the data was read does nothing when the data says it is not offered', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByRole('button', { name: 'Crawl!' }));
  await fireEvent.press(screen.getByText('Right now, one tap'));

  await act(async () => answerWith(waiting));
  expect(app.getPathname()).toBe('/new');
  expect(screen.getAllByText('You asked to join a crawl')).toHaveLength(2);

  // And it is not kept for later: the request goes, and nothing starts by itself.
  await act(async () => answerWith(null));
  await act(async () => {
    await Promise.resolve();
  });
  expect(app.getPathname()).toBe('/new');
  expect(screen.getByText('Right now, one tap')).toBeTruthy();
});

test('with a name, the kept press starts one crawl and opens it, however often it was pressed', async () => {
  // The real start, held until the test lets it go, so that presses can land while it runs.
  const real = startCrawlNavigation.startCrawlFlow;
  let letGo: () => void = () => undefined;
  const heldBack = new Promise<void>((resolve) => (letGo = resolve));
  const start = jest
    .spyOn(startCrawlNavigation, 'startCrawlFlow')
    .mockImplementation(async (...args) => {
      await heldBack;
      return real(...args);
    });
  const app = await pressedEarlyWithAName();
  await fireEvent.press(screen.getByText('Right now, one tap'));
  expect(start).not.toHaveBeenCalled();

  await act(async () => answerWith(null));
  expect(start).toHaveBeenCalledTimes(1);
  // While it starts: more presses, and the data read again (as when the database changes).
  await fireEvent.press(screen.getByText('Right now, one tap'));
  await act(async () => answerWith(undefined));
  await act(async () => answerWith(null));
  await fireEvent.press(screen.getByText('Right now, one tap'));
  await act(async () => letGo());

  await waitFor(() => expect(app.getPathname()).toMatch(/^\/crawl\/[^/]+\/map$/));
  await act(async () => {
    for (let turn = 0; turn < 50; turn++) await Promise.resolve();
  });
  expect(start).toHaveBeenCalledTimes(1);
  expect(app.getPathname()).toMatch(/^\/crawl\/[^/]+\/map$/);
  expect(await appDatabase().all('SELECT id FROM crawls')).toHaveLength(1);
});

test('a kept press whose start fails says so, and the next press tries again', async () => {
  const start = jest
    .spyOn(startCrawlNavigation, 'startCrawlFlow')
    .mockRejectedValueOnce(new Error('the disk is full'));
  const app = await pressedEarlyWithAName();

  await act(async () => answerWith(null));

  expect(await screen.findByText('Could not start the crawl: the disk is full')).toBeTruthy();
  expect(app.getPathname()).toBe('/new');
  expect(start).toHaveBeenCalledTimes(1);

  await fireEvent.press(screen.getByText('Right now, one tap'));
  await waitFor(() => expect(app.getPathname()).toMatch(/^\/crawl\/[^/]+\/map$/));
  expect(screen.queryByText(/^Could not start/)).toBeNull();
});
