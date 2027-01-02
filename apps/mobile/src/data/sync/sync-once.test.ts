import { act, waitFor } from '@testing-library/react-native';

import { resetClock, setClock } from '../clock';
import { startCrawl, useCrawls } from '../crawls';
import { migrate } from '../db/migrate';
import { migrations } from '../db/migrations';
import { createTestDatabase } from '../db/testing/test-database';
import type { Database } from '../db/types';
import { ensureIdentity, type Identity } from '../identity/identity';
import { createMemoryKeyStore, type KeyStore } from '../identity/key-store';
import { resetIdSource } from '../ids';
import { setName } from '../me';
import { pinClockAndIds, PINNED_TIME, renderDataHook } from '../testing/device-database';
import { ApiResponseError, ApiUnreachableError } from './api';
import { useLastSyncAt } from './last-ok';
import { pushOutbox } from './push';
import { createSession } from './session';
import { syncOnce } from './sync-once';
import { createFakeServer, type FakeServer } from './testing/fake-server';
import { registerNameStartPull } from './testing/scenario';

jest.mock('expo-crypto', () => jest.requireActual('../testing/expo-crypto-node'));

let db: Database;
let server: FakeServer;
let keyStore: KeyStore;
let me: Identity;

beforeEach(async () => {
  pinClockAndIds();
  db = createTestDatabase();
  await migrate(db, migrations);
  keyStore = createMemoryKeyStore();
  me = await ensureIdentity(db, keyStore);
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

it('the whole path against the fake', async () => {
  const { personId, crawlId } = await registerNameStartPull({
    database: db,
    api: server,
    keyStore,
  });
  expect(server.persons.get(personId)).toEqual({ name: 'Ana' });
  expect([...server.crawls.keys()]).toEqual([crawlId]);
});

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

  await act(() => syncOnce(deps()));
  await waitFor(() => expect(result.current).toMatchObject([{ sendState: 'sent' }]));
  // Shown throughout: never an empty list in between.
  expect([...seen]).toEqual([`${crawlId} waiting`, `${crawlId} sent`]);
});

it('a crawl started after the server forgot the device is read', async () => {
  await setName(db, 'Ana');
  const old = await startCrawl(db);
  await syncOnce(deps());
  server.crawlEnds(old);
  await syncOnce(deps());
  const personPosition = () => db.get("SELECT position FROM feed_positions WHERE feed = 'person'");
  expect(await personPosition()).toEqual({ position: 4 });

  server.forgetDevice(me.deviceId);
  // With the profile and the crawl these make four changes: as long as the old feed was.
  await setName(db, 'Anja');
  await setName(db, 'Anka');
  const crawlId = await startCrawl(db);
  await syncOnce(deps());

  expect(await personPosition()).toEqual({ position: 4 });
  expect(await db.all('SELECT id, pending_action_id FROM crawls')).toEqual([
    { id: crawlId, pending_action_id: null },
  ]);
  expect(await db.all("SELECT * FROM feed_positions WHERE feed <> 'person'")).toEqual([
    { feed: crawlId, position: 3 },
  ]);
  // The old crawl's details went with it.
  expect(await db.all('SELECT crawl_id FROM crawl_details')).toEqual([{ crawl_id: crawlId }]);
  const { result } = await renderDataHook(db, useCrawls);
  await waitFor(() => expect(result.current).toMatchObject([{ id: crawlId, sendState: 'sent' }]));
});

describe('the server forgot the device', () => {
  const crawls = () => db.all('SELECT id, pending_action_id FROM crawls');
  const names = () => db.all("SELECT status FROM outbox WHERE type = 'set-name'");

  it('a crawl it had accepted and no pull had seen is gone, and a new one can start', async () => {
    await startCrawl(db);
    await pushOutbox(deps());
    server.forgetDevice(me.deviceId);
    await syncOnce(deps());
    expect(await crawls()).toEqual([]);
    expect(await db.all('SELECT * FROM crawl_members')).toEqual([]);

    const crawlId = await startCrawl(db);
    await syncOnce(deps());
    expect(await crawls()).toEqual([{ id: crawlId, pending_action_id: null }]);
  });

  it('a crawl still waiting to be sent stays and is sent', async () => {
    await syncOnce(deps());
    const crawlId = await startCrawl(db);
    server.forgetDevice(me.deviceId);
    await syncOnce(deps());
    expect(await crawls()).toEqual([{ id: crawlId, pending_action_id: null }]);
    expect([...server.crawls.keys()]).toEqual([crawlId]);
  });

  it('a refused crawl stays', async () => {
    const crawlId = await startCrawl(db);
    server.refuseNext('start-crawl', 'already_in_crawl');
    await syncOnce(deps());
    server.forgetDevice(me.deviceId);
    await syncOnce(deps());
    expect(await crawls()).toEqual([{ id: crawlId, pending_action_id: expect.any(String) }]);
    expect(await db.all('SELECT status FROM outbox')).toEqual([{ status: 'refused' }]);
  });

  it('the name stays and is sent again', async () => {
    await setName(db, 'Ana');
    await syncOnce(deps());
    server.forgetDevice(me.deviceId);
    // Nothing waits, so it is the pull that finds out. The name waits for the next cycle, which
    // the runner starts because the outbox was written.
    await syncOnce(deps());
    expect(await readMe()).toEqual({ name: 'Ana', server_name: null });
    expect(await names()).toEqual([{ status: 'waiting' }]);

    await syncOnce(deps());
    expect(await db.all('SELECT name, server_name, name_action_id FROM me')).toEqual([
      { name: 'Ana', server_name: 'Ana', name_action_id: null },
    ]);
    expect(await names()).toEqual([]);
    expect(server.persons.get(me.personId)).toEqual({ name: 'Ana' });
  });

  it('a name already waiting is not added a second time', async () => {
    await setName(db, 'Ana');
    await syncOnce(deps());
    await setName(db, 'Anja');
    server.forgetDevice(me.deviceId);
    // The device registers again, and the push itself is lost.
    server.failNext('push', new ApiUnreachableError('lost'));
    await expect(syncOnce(deps())).rejects.toThrow(ApiUnreachableError);
    expect(await names()).toEqual([{ status: 'waiting' }]);

    await syncOnce(deps());
    expect(await readMe()).toEqual({ name: 'Anja', server_name: 'Anja' });
    expect(server.persons.get(me.personId)).toEqual({ name: 'Anja' });
  });

  it('a person with no name gets none', async () => {
    await syncOnce(deps());
    server.forgetDevice(me.deviceId);
    await syncOnce(deps());
    expect(await names()).toEqual([]);
  });
});

describe('when the device last heard from the server', () => {
  const lastOk = () => db.get("SELECT value FROM meta WHERE key = 'sync.last_ok_at'");

  it('is nothing before the first sync, and the time of a cycle that pushed and pulled', async () => {
    const seen = await renderDataHook(db, () => useLastSyncAt());
    await waitFor(() => expect(seen.result.current).toBeNull());
    await act(async () => {
      await setName(db, 'Ana');
      await syncOnce(deps());
    });
    expect(await lastOk()).toEqual({ value: PINNED_TIME });
    await waitFor(() => expect(seen.result.current).toBe(PINNED_TIME));

    // A later cycle moves it, also one that refused an action: the server was heard.
    const later = new Date(Date.parse(PINNED_TIME) + 60_000);
    setClock(() => later);
    server.refuseNext('set-name', 'name_length');
    await act(async () => {
      await setName(db, 'Bor');
      await syncOnce(deps());
    });
    await waitFor(() => expect(seen.result.current).toBe(later.toISOString()));
    await seen.unmount();
  });

  it('is written once a minute at most, however often the device syncs', async () => {
    const at = (ms: number) => setClock(() => new Date(Date.parse(PINNED_TIME) + ms));
    const written = jest.fn();
    const stop = db.onChange((tables) => {
      if (tables.has('meta')) written();
    });
    await syncOnce(deps());
    expect(written).toHaveBeenCalledTimes(1);
    at(4_000);
    await syncOnce(deps());
    at(59_000);
    await syncOnce(deps());
    expect(written).toHaveBeenCalledTimes(1);
    expect(await lastOk()).toEqual({ value: PINNED_TIME });
    at(60_000);
    await syncOnce(deps());
    expect(written).toHaveBeenCalledTimes(2);
    expect(await lastOk()).toEqual({
      value: new Date(Date.parse(PINNED_TIME) + 60_000).toISOString(),
    });
    // The clock was set back: the time held is later than now, and is written over.
    at(0);
    await syncOnce(deps());
    expect(await lastOk()).toEqual({ value: PINNED_TIME });
    stop();
  });

  it('is not written by a cycle whose push or pull failed, or that had no connection', async () => {
    await setName(db, 'Ana');
    // The push fails and the pull gets through, then the other way round.
    server.failNext('push', new ApiResponseError(500, null));
    await expect(syncOnce(deps())).rejects.toThrow();
    server.failNext('pull', new ApiResponseError(500, null));
    await expect(syncOnce(deps())).rejects.toThrow();
    expect(syncCalls()).toEqual(['push', 'pull', 'push', 'pull']);
    server.offline(true);
    await expect(syncOnce(deps())).rejects.toThrow(ApiUnreachableError);
    expect(await lastOk()).toBeNull();
  });
});
