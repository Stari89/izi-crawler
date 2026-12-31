import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';

import { migrate } from '@/data/db/migrate';
import { migrations } from '@/data/db/migrations';
import { createTestDatabase } from '@/data/db/testing/test-database';
import type { Database } from '@/data/db/types';
import { readIdentity } from '@/data/identity/identity';
import { resetOnline, setApiReachable } from '@/data/online';
import { openAppDatabase } from '@/data/open';
import { createHttpApi } from '@/data/sync/http-api';
import { startSync } from '@/data/sync/runner';
import { createFakeServer, type FakeServer } from '@/data/sync/testing/fake-server';

import { renderApp } from './render-app';

const mockStored = new Map<string, string>();
jest.mock('expo-crypto', () => jest.requireActual('@/data/testing/expo-crypto-node'));
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockStored.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void mockStored.set(key, value),
}));
jest.mock('expo-network', () => ({
  NetworkStateType: { UNKNOWN: 'UNKNOWN' },
  getNetworkStateAsync: async () => ({}),
  addNetworkStateListener: () => ({ remove: () => undefined }),
}));
jest.mock('@/data/open', () => ({ openAppDatabase: jest.fn() }));
jest.mock('@/data/sync/http-api', () => ({ createHttpApi: jest.fn() }));
jest.mock('@/data/sync/runner', () => {
  const actual = jest.requireActual<typeof import('@/data/sync/runner')>('@/data/sync/runner');
  return { ...actual, startSync: jest.fn(actual.startSync) };
});

const envUrl = process.env.EXPO_PUBLIC_API_URL;
let db: Database;
let server: FakeServer;
let events: string[];

beforeEach(async () => {
  jest.clearAllMocks();
  process.env.EXPO_PUBLIC_API_URL = 'http://sync.test';
  mockStored.clear();
  events = [];
  const opened = createTestDatabase();
  await migrate(opened, migrations);
  let closing: Promise<void> | undefined;
  db = {
    ...opened,
    close: () => {
      if (!closing) events.push('close');
      return (closing ??= opened.close());
    },
  };
  server = createFakeServer();
  jest.mocked(openAppDatabase).mockResolvedValue({ database: db, fixture: null });
  jest.mocked(createHttpApi).mockReturnValue(server);
});

afterEach(async () => {
  runner()?.stop();
  await db.close();
  resetOnline();
  if (envUrl === undefined) delete process.env.EXPO_PUBLIC_API_URL;
  else process.env.EXPO_PUBLIC_API_URL = envUrl;
});

const runner = () =>
  jest.mocked(startSync).mock.results[0]?.value as ReturnType<typeof startSync> | undefined;
const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => fireEvent.press(button(name));

async function openScreen(url = '/dev/sync') {
  await renderApp(url);
  await screen.findByText('Nothing waiting');
}

test('opening it only reads', async () => {
  await openScreen();
  expect(screen.getByRole('header', { name: 'Sync' })).toBeTruthy();
  expect(screen.getByText('Identity: None yet')).toBeTruthy();
  expect(screen.getByText('Online')).toBeTruthy();
  expect(screen.getByText('Sync: not started')).toBeTruthy();
  expect(screen.getByText('Name: None')).toBeTruthy();
  expect(screen.getByText('No crawls')).toBeTruthy();
  for (const name of ['Start the sync', 'Set the name', 'Start a crawl']) {
    expect(button(name)).toBeEnabled();
  }
  expect(button('Sync now')).toBeDisabled();
  expect(await readIdentity(db)).toBeNull();
  expect(mockStored.size).toBe(0);
  expect(startSync).not.toHaveBeenCalled();
  expect(createHttpApi).not.toHaveBeenCalled();
});

test('Set the name waits in the outbox, and Discard removes it', async () => {
  await openScreen();
  await press('Set the name');
  expect(await screen.findByText('Name: Tester (waiting)')).toBeTruthy();
  expect(await screen.findByText('set-name: waiting')).toBeTruthy();
  const { deviceId } = (await readIdentity(db))!;
  expect(await screen.findByText(`Identity: ${deviceId.slice(0, 8)}, not registered`)).toBeTruthy();

  await press('Discard');
  expect(await screen.findByText('Nothing waiting')).toBeTruthy();
  expect(await screen.findByText('Name: None')).toBeTruthy();
  expect(server.calls).toEqual([]);
});

test('Start a crawl shows the crawl, and a second one shows the error', async () => {
  await openScreen();
  await press('Start a crawl');
  expect(await screen.findByText('start-crawl: waiting')).toBeTruthy();
  const crawl = await db.get<{ started_at: string }>('SELECT started_at FROM crawls');
  expect(await screen.findByText(`${crawl!.started_at} (waiting)`)).toBeTruthy();
  await press('Start a crawl');
  expect(await screen.findByText('You are already in a crawl')).toBeTruthy();
  // The next action takes the message away.
  await press('Set the name');
  await waitFor(() => expect(screen.queryByText('You are already in a crawl')).toBeNull());
});

test('an entry on its way cannot be discarded, and the screen says so', async () => {
  await openScreen();
  await press('Set the name');
  await screen.findByText('set-name: waiting');
  await act(() => db.run("UPDATE outbox SET first_sent_at = '2026-12-31T18:00:00.000Z'"));
  await press('Discard');
  expect(
    await screen.findByText('The action is already on its way and cannot be discarded'),
  ).toBeTruthy();
  expect(screen.getByText('set-name: waiting')).toBeTruthy();
});

test('Start the sync sends what waits, Sync now asks again, Stop the sync stops', async () => {
  await openScreen();
  await press('Set the name');
  await screen.findByText('Name: Tester (waiting)');
  await press('Start the sync');
  expect(createHttpApi).toHaveBeenCalledWith('http://sync.test');
  expect(await screen.findByText('Name: Tester (sent)')).toBeTruthy();
  expect(await screen.findByText('Sync: idle')).toBeTruthy();
  expect(screen.getByText('Nothing waiting')).toBeTruthy();
  expect(screen.getByText(/^Identity: .{8}, registered$/)).toBeTruthy();

  const pulls = () => server.calls.filter(({ call }) => call === 'pull').length;
  const before = pulls();
  await press('Sync now');
  await waitFor(() => expect(pulls()).toBe(before + 1));
  await screen.findByText('Sync: idle');

  const stop = jest.spyOn(runner()!, 'stop');
  await press('Stop the sync');
  expect(stop).toHaveBeenCalledTimes(1);
  expect(await screen.findByText('Sync: not started')).toBeTruthy();
  expect(button('Start the sync')).toBeEnabled();
  expect(button('Sync now')).toBeDisabled();
});

test('a refusal shows its reason', async () => {
  server.refuseNext('set-name', 'name_length');
  server.refuseNext('start-crawl', 'already_in_crawl');
  await openScreen();
  await press('Set the name');
  await screen.findByText('set-name: waiting');
  await press('Start a crawl');
  await screen.findByText('start-crawl: waiting');
  await press('Start the sync');
  expect(await screen.findByText(/^Name: None \(refused: .+\)$/)).toBeTruthy();
  expect(await screen.findByText(/^set-name: refused: .+$/)).toBeTruthy();
  expect(await screen.findByText(/^start-crawl: refused: .+$/)).toBeTruthy();
  expect(await screen.findByText(/^\d{4}-.+Z \(refused: .+\)$/)).toBeTruthy();
  await screen.findByText('Sync: idle');
});

test('a sync that cannot reach the API waits, and one that cannot go on says why', async () => {
  server.offline(true);
  await openScreen();
  await press('Start the sync');
  expect(await screen.findByText('Sync: waiting to retry')).toBeTruthy();
  expect(await screen.findByText('Offline')).toBeTruthy();
  server.offline(false);
  mockStored.clear();
  await db.run("UPDATE identity SET registered_at = '2026-12-31T18:00:00.000Z'");
  await press('Sync now');
  expect(await screen.findByText("Sync: stopped: The device's key is missing")).toBeTruthy();
});

test('without an API address Start the sync says so and starts nothing', async () => {
  delete process.env.EXPO_PUBLIC_API_URL;
  await openScreen();
  await press('Start the sync');
  expect(await screen.findByText('API URL not configured')).toBeTruthy();
  expect(startSync).not.toHaveBeenCalled();
  expect(screen.getByText('Sync: not started')).toBeTruthy();
});

test('Offline follows the online state', async () => {
  await openScreen();
  await act(async () => setApiReachable(false));
  expect(screen.getByText('Offline')).toBeTruthy();
  expect(screen.queryByText('Online')).toBeNull();
});

test('leaving stops the runner, then closes the database', async () => {
  await openScreen();
  await press('Start the sync');
  await screen.findByText('Sync: idle');
  const started = runner()!;
  const stop = started.stop;
  jest.spyOn(started, 'stop').mockImplementation(() => {
    events.push('stop');
    stop();
  });
  await act(async () => router.replace('/dev'));
  await waitFor(() => expect(events).toEqual(['stop', 'close']));
});

test('leaving while it opens gives the opening up', async () => {
  let finish!: () => void;
  jest.mocked(openAppDatabase).mockReturnValue(
    new Promise((resolve) => {
      finish = () => resolve({ database: db, fixture: null });
    }),
  );
  await renderApp('/dev/sync');
  expect(screen.getByText('Opening...')).toBeTruthy();
  const { signal } = jest.mocked(openAppDatabase).mock.calls[0]![1]!;
  expect(signal!.aborted).toBe(false);
  await act(async () => router.replace('/dev'));
  expect(signal!.aborted).toBe(true);
  await act(async () => finish());
  expect(events).toEqual(['close']);
});

test('a database that does not open shows why', async () => {
  jest.mocked(openAppDatabase).mockRejectedValue(new Error('held by another tab'));
  await renderApp('/dev/sync');
  expect(await screen.findByText('Could not open: held by another tab')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Start the sync' })).toBeNull();
});

test("a fixture opens its own database and leaves the device's key alone", async () => {
  jest.mocked(openAppDatabase).mockResolvedValue({ database: db, fixture: 'empty' });
  await openScreen('/dev/sync?fixture=empty');
  expect(openAppDatabase).toHaveBeenCalledWith('empty', expect.anything());
  await press('Set the name');
  await screen.findByText('Name: Tester (waiting)');
  expect(mockStored.size).toBe(0);
});
