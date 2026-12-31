import { waitFor } from '@testing-library/react-native';

import { resetClock } from '../clock';
import { startCrawl, useCrawls } from '../crawls';
import { migrate } from '../db/migrate';
import { migrations } from '../db/migrations';
import { createTestDatabase } from '../db/testing/test-database';
import type { Database } from '../db/types';
import { ensureIdentity } from '../identity/identity';
import { createMemoryKeyStore, type KeyStore } from '../identity/key-store';
import { resetIdSource } from '../ids';
import { setName } from '../me';
import { pinClockAndIds, renderDataHook } from '../testing/device-database';
import { ApiResponseError, ApiUnreachableError } from './api';
import { pushOutbox } from './push';
import { createSession } from './session';
import { syncOnce } from './sync-once';
import { createFakeServer, type FakeServer } from './testing/fake-server';

jest.mock('expo-crypto', () => jest.requireActual('../testing/expo-crypto-node'));

let db: Database;
let server: FakeServer;
let keyStore: KeyStore;

beforeEach(async () => {
  pinClockAndIds();
  db = createTestDatabase();
  await migrate(db, migrations);
  keyStore = createMemoryKeyStore();
  await ensureIdentity(db, keyStore);
  server = createFakeServer();
});

afterEach(async () => {
  resetClock();
  resetIdSource();
  await db.close();
});

// Each call has a session of its own, as after a restart.
const deps = () => ({
  database: db,
  api: server,
  session: createSession({ database: db, api: server, keyStore }),
});
const syncCalls = () =>
  server.calls.map(({ call }) => call).filter((call) => call === 'push' || call === 'pull');
const readMe = () => db.get('SELECT name, server_name FROM me');

it('syncOnce pushes, then pulls', async () => {
  await setName(db, 'Ana');
  await syncOnce(deps());
  expect(syncCalls()).toEqual(['push', 'pull']);
  expect(await readMe()).toEqual({ name: 'Ana', server_name: 'Ana' });
});

it('syncOnce with no connection rejects with ApiUnreachableError and pulls nothing', async () => {
  await setName(db, 'Ana');
  const lost = new ApiUnreachableError('lost');
  // Only the push fails: a pull would get through.
  server.failNext('push', lost);
  await expect(syncOnce(deps())).rejects.toBe(lost);
  expect(syncCalls()).toEqual(['push']);

  server.offline(true);
  await expect(syncOnce(deps())).rejects.toThrow(ApiUnreachableError);
  expect(syncCalls()).not.toContain('pull');
});

it('syncOnce still pulls after a refused action', async () => {
  await setName(db, 'Ana');
  server.refuseNext('set-name', 'name_length');
  await syncOnce(deps());
  expect(syncCalls()).toEqual(['push', 'pull']);
  expect(await db.all('SELECT status FROM outbox')).toEqual([{ status: 'refused' }]);
  expect(await readMe()).toEqual({ name: null, server_name: null });
});

it("syncOnce still pulls after another error of the push, and rejects with the push's", async () => {
  await setName(db, 'Ana');
  const failed = new ApiResponseError(500, null);
  server.failNext('push', failed);
  await expect(syncOnce(deps())).rejects.toBe(failed);
  expect(syncCalls()).toEqual(['push', 'pull']);
  expect(await db.get('SELECT position FROM feed_positions')).toEqual({ position: 1 });

  server.failNext('push', failed);
  server.failNext('pull', new ApiUnreachableError('lost'));
  await expect(syncOnce(deps())).rejects.toBe(failed);
  expect(syncCalls()).toEqual(['push', 'pull', 'push', 'pull']);
});

it("syncOnce rejects with the pull's error after a push that succeeded", async () => {
  const failed = new ApiResponseError(500, null);
  server.failNext('pull', failed);
  await expect(syncOnce(deps())).rejects.toBe(failed);
});

it('closed between the accepted push and the pull', async () => {
  const crawlId = await startCrawl(db);
  await pushOutbox(deps());
  expect(await db.all('SELECT * FROM outbox')).toEqual([]);

  const seen = new Set<string>();
  const { result } = await renderDataHook(db, () => {
    const crawls = useCrawls();
    if (crawls) seen.add(crawls.map(({ id, sendState }) => `${id} ${sendState}`).join());
    return crawls;
  });
  await waitFor(() => expect(result.current).toMatchObject([{ sendState: 'waiting' }]));

  await syncOnce(deps());
  await waitFor(() => expect(result.current).toMatchObject([{ sendState: 'sent' }]));
  // Shown throughout: never an empty list in between.
  expect([...seen]).toEqual([`${crawlId} waiting`, `${crawlId} sent`]);
});
