import { resetClock } from '../clock';
import type { Database, Engine } from '../db/types';
import { readIdentity } from '../identity/identity';
import { createMemoryKeyStore, type KeyStore } from '../identity/key-store';
import { resetIdSource } from '../ids';
import { startCrawl } from '../crawls';
import { setName } from '../me';
import { isOffline, resetOnline } from '../online';
import { openAppDatabase } from '../open';
import { ApiResponseError, ApiUnreachableError } from '../sync/api';
import { createFakeServer, type FakeServer } from '../sync/testing/fake-server';
import { type AppData, type AppDataState, createAppData } from './app-data';
import { DEVICE_TABLES, isDeleteRequested } from './delete-my-data';

jest.mock('expo-crypto', () => jest.requireActual('../testing/expo-crypto-node'));
const mockNetworkListeners = new Set<(state: { isConnected: boolean }) => void>();
jest.mock('expo-network', () => ({
  NetworkStateType: { UNKNOWN: 'UNKNOWN' },
  getNetworkStateAsync: async () => ({}),
  addNetworkStateListener: (listener: (state: { isConnected: boolean }) => void) => {
    mockNetworkListeners.add(listener);
    return { remove: () => void mockNetworkListeners.delete(listener) };
  },
}));
const systemSays = (isConnected: boolean) => {
  for (const listener of [...mockNetworkListeners]) listener({ isConnected });
};

// The files of the "device": an engine per file name that outlives a close, as a file does.
const mockFiles = new Map<string, Engine>();
const mockEvents: string[] = [];
let mockOpenFailure: Error | null = null;
jest.mock('../db/expo-engine', () => ({
  openExpoEngine: async (name: string) => {
    if (mockOpenFailure) throw mockOpenFailure;
    mockEvents.push(`open ${name}`);
    let engine = mockFiles.get(name);
    if (!engine)
      mockFiles.set(
        name,
        (engine = jest.requireActual('../db/testing/node-engine').createNodeEngine() as Engine),
      );
    return {
      ...engine,
      close: async () => {
        mockEvents.push(`close ${name}`);
      },
    };
  },
  deleteExpoDatabase: async (name: string) => {
    await mockFiles.get(name)?.close();
    mockFiles.delete(name);
  },
}));

let server: FakeServer;
let keyStore: KeyStore;
let hasApi: boolean;
let app: AppData;

beforeEach(() => {
  server = createFakeServer();
  keyStore = createMemoryKeyStore();
  hasApi = true;
  mockOpenFailure = null;
  mockEvents.length = 0;
  app = createAppData({
    open: (fixture) => openAppDatabase(fixture),
    createApi: () => (hasApi ? server : null),
    deviceKeyStore: keyStore,
  });
});

afterEach(async () => {
  await app.close();
  for (const engine of mockFiles.values()) await engine.close();
  mockFiles.clear();
  resetOnline();
  resetClock();
  resetIdSource();
});

async function until(condition: () => boolean | Promise<boolean>, what: string): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (await condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting until ${what}`);
}

type Open = Extract<AppDataState, { kind: 'open' }>;

async function opened(fixture: string | null = null): Promise<Open> {
  app.open(fixture);
  await until(
    () => {
      const state = app.state();
      return state.kind === 'failed' || (state.kind === 'open' && state.fixture === fixture);
    },
    `the database ${fixture ?? 'of the app'} is open`,
  );
  const state = app.state();
  if (state.kind !== 'open') throw new Error(`not open: ${JSON.stringify(state)}`);
  return state;
}

const openState = (): Open => {
  const state = app.state();
  if (state.kind !== 'open') throw new Error(`not open: ${state.kind}`);
  return state;
};

const identityOf = async (database: Database = app.database) => (await readIdentity(database))!;
const callsOf = () => server.calls.map(({ call }) => call);
const idle = () => until(() => openState().runner?.status().kind === 'idle', 'the sync is idle');

// A name that was sent and pulled, on a registered device.
async function named(name = 'Ana'): Promise<void> {
  await opened();
  await setName(app.database, name);
  await until(() => [...server.persons.values()].some((p) => p.name === name), 'the name arrived');
  await until(() => openState().runner !== null, 'the sync runs');
  await idle();
}

describe('opening', () => {
  it('starts as the first opening', () => {
    expect(app.state()).toEqual({ kind: 'opening', isFirst: true });
  });

  it('makes the identity on first open, and asks the server nothing', async () => {
    const state = await opened();
    expect(state).toMatchObject({ fixture: null, runner: null, syncOff: 'quiet' });
    const identity = await identityOf();
    expect(identity.registered).toBe(false);
    expect(await keyStore.load()).toHaveLength(32);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(server.calls).toEqual([]);
  });

  it('the first action starts the sync, which registers and sends it', async () => {
    await opened();
    await setName(app.database, 'Ana');
    await until(() => [...server.persons.values()][0]?.name === 'Ana', 'the name arrived');
    await until(() => openState().syncOff === null, 'the state says the sync runs');
    expect(openState().runner).not.toBeNull();
    expect((await identityOf()).registered).toBe(true);
  });

  it('a registered device syncs when it opens', async () => {
    await named();
    await app.close();
    const before = server.calls.length;
    const state = await opened();
    expect(state.runner).not.toBeNull();
    await until(() => server.calls.length > before, 'the sync asked the server');
    expect(callsOf().slice(before)).toContain('pull');
  });

  it('without an API address nothing syncs and the name waits', async () => {
    hasApi = false;
    const state = await opened();
    expect(state.syncOff).toBe('no-api-url');
    await setName(app.database, 'Ana');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(openState().runner).toBeNull();
    expect(server.calls).toEqual([]);
  });

  it('a failed open says why, and retry opens', async () => {
    mockOpenFailure = new Error('the file is held by another tab');
    app.open(null);
    await until(() => app.state().kind === 'failed', 'the open failed');
    expect(app.state()).toEqual({
      kind: 'failed',
      isFirst: true,
      message: 'the file is held by another tab',
    });
    mockOpenFailure = null;
    app.retry();
    await until(() => app.state().kind === 'open', 'the retry opened');
  });

  it('an open that fails after the file opened frees the file, so retry opens it', async () => {
    await openAppDatabase(null).then((o) => o.database.close());
    const engine = mockFiles.get('izi.db')!;
    // The identity cannot be read: the opening fails with the file open.
    await engine.run('ALTER TABLE identity RENAME TO gone', []);
    app.open(null);
    await until(() => app.state().kind === 'failed', 'the opening failed');
    expect(mockEvents.at(-1)).toBe('close izi.db');
    await engine.run('ALTER TABLE gone RENAME TO identity', []);
    app.retry();
    await until(() => app.state().kind === 'open', 'the retry opened it');
  });

  it('a registered identity whose key is gone opens, and does not sync', async () => {
    await named();
    await app.close();
    await keyStore.clear();
    const before = server.calls.length;
    const state = await opened();
    expect(state).toMatchObject({ keyMissing: true, runner: null, syncOff: 'key-missing' });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(server.calls).toHaveLength(before);
  });

  it('close stops the sync, closes the database, and a later open works', async () => {
    await named();
    const { runner } = openState();
    await app.close();
    expect(app.state()).toEqual({ kind: 'opening', isFirst: false });
    expect(mockEvents.at(-1)).toBe('close izi.db');
    const calls = server.calls.length;
    runner!.requestSync();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(server.calls).toHaveLength(calls);
    await opened();
  });
});

describe('fixtures', () => {
  it('a fixture opens in place of the real database, with a key of its own, and never syncs', async () => {
    await named();
    const realKey = await keyStore.load();
    const real = await identityOf();
    mockEvents.length = 0;
    const calls = server.calls.length;

    const state = await opened('named');
    expect(state).toMatchObject({ fixture: 'named', runner: null, syncOff: 'fixture' });
    // One database at a time: the real one was closed before the fixture's was opened.
    expect(mockEvents).toEqual(['close izi.db', 'open fixture-named.db']);
    expect((await identityOf()).deviceId).not.toBe(real.deviceId);
    await setName(app.database, 'Somebody else');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(server.calls).toHaveLength(calls);
    expect(await keyStore.load()).toEqual(realKey);

    await opened(null);
    expect((await identityOf()).deviceId).toBe(real.deviceId);
    expect(await app.database.get('SELECT name FROM me')).toEqual({ name: 'Ana' });
  });

  it('an empty fixture gets an identity, as a first open does', async () => {
    await opened('empty');
    expect((await identityOf()).registered).toBe(false);
    expect(await keyStore.load()).toBeNull();
  });

  it('of two opens asked for at once, the last one stays open', async () => {
    app.open('named');
    app.open('empty');
    app.open(null);
    await until(() => app.state().kind === 'open', 'something opened');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(openState().fixture).toBeNull();
    expect(mockEvents.filter((event) => event.startsWith('open')).at(-1)).toBe('open izi.db');
    const opens = mockEvents.filter((event) => event.startsWith('open')).length;
    const closes = mockEvents.filter((event) => event.startsWith('close')).length;
    expect(opens - closes).toBe(1);
  });

  it('a read made right after another database is asked for is answered by that one', async () => {
    await opened();
    await setName(app.database, 'Real');
    app.open('named');
    // No turn of the queue has passed: the real database is still the open one.
    const read = app.database.get<{ name: string }>('SELECT name FROM me');
    await expect(app.database.run('DELETE FROM me')).rejects.toThrow('not open right now');
    expect(await read).toEqual({ name: 'Ana' });
    expect(openState().fixture).toBe('named');
  });

  it('a change asked for and asked back at once leaves the open database answering', async () => {
    await opened();
    await setName(app.database, 'Real');
    app.open('named');
    app.open(null);
    expect(await app.database.get('SELECT name FROM me')).toEqual({ name: 'Real' });
    expect(openState().fixture).toBeNull();
    await setName(app.database, 'Still');
    expect(mockEvents.filter((event) => event.startsWith('open fixture'))).toEqual([]);
  });

  it('a database that opens after another was asked for answers nobody', async () => {
    const seen: unknown[] = [];
    let read: Promise<unknown> | null = null;
    const other: AppData = createAppData({
      open: async (fixture) => {
        const result = await openAppDatabase(fixture);
        if (fixture === null) {
          // The fixture is asked for while the app's own database opens, and a screen reads.
          other.open('named');
          read = other.database.get('SELECT name FROM me').then((row) => seen.push(row));
        }
        return result;
      },
      createApi: () => null,
      deviceKeyStore: keyStore,
    });
    other.open(null);
    await until(() => seen.length === 1, 'the read is answered');
    expect(seen).toEqual([{ name: 'Ana' }]);
    await read;
    await other.close();
  });

  it('a database asked for while another attaches gets the reads, not that one', async () => {
    const seen: unknown[] = [];
    let isAsked = false;
    const other: AppData = createAppData({
      open: async (fixture) => {
        const opened = await openAppDatabase(fixture);
        if (fixture !== null) return opened;
        const { database } = opened;
        // The attach reads the table names: the fixture is asked for at that moment.
        const all: typeof database.all = (sql, params) => {
          if (!isAsked && sql.includes('sqlite_master')) {
            isAsked = true;
            other.open('named');
            void other.database.get('SELECT name FROM me').then((row) => seen.push(row));
          }
          return database.all(sql, params);
        };
        return { ...opened, database: { ...database, all } };
      },
      createApi: () => null,
      deviceKeyStore: keyStore,
    });
    other.open(null);
    await until(() => seen.length === 1, 'the read is answered');
    expect(isAsked).toBe(true);
    expect(seen).toEqual([{ name: 'Ana' }]);
    await other.close();
  });

  it('asking for the database that is open does nothing', async () => {
    await opened();
    mockEvents.length = 0;
    app.open(null);
    await app.pauseSync();
    expect(mockEvents).toEqual([]);
  });

  it('a screen that reads during a switch is answered by the new database', async () => {
    await named();
    app.open('named');
    const answer = app.database.get<{ name: string }>('SELECT name FROM me');
    await opened('named');
    expect(await answer).toEqual({ name: expect.any(String) });
  });
});

describe('Delete my data', () => {
  it('a device that never registered clears itself with no connection', async () => {
    await opened();
    server.offline(true);
    const before = await identityOf();
    const oldKey = await keyStore.load();
    await app.database.run("INSERT INTO meta (key, value) VALUES ('dev.counter', '3')");

    expect(await app.deleteMyData()).toBe('deleted');
    const after = await identityOf();
    expect(after.deviceId).not.toBe(before.deviceId);
    expect(after.personId).not.toBe(before.personId);
    expect(after.registered).toBe(false);
    expect(await keyStore.load()).not.toEqual(oldKey);
    expect(await app.database.all('SELECT * FROM meta')).toEqual([]);
    expect(server.calls).toEqual([]);
    expect(openState().syncOff).toBe('quiet');
  });

  it('a waiting name of a device that never registered goes with it', async () => {
    hasApi = false;
    await opened();
    await setName(app.database, 'Ana');
    expect(await app.deleteMyData()).toBe('deleted');
    expect(await app.database.all('SELECT * FROM outbox')).toEqual([]);
    expect(await app.database.all('SELECT * FROM me')).toEqual([]);
  });

  it('a registered device is deleted on the server, then cleared, and is as on first open', async () => {
    await named();
    const before = await identityOf();
    const { runner } = openState();

    expect(await app.deleteMyData()).toBe('deleted');
    expect(server.persons.size).toBe(0);
    for (const table of DEVICE_TABLES.filter((t) => t !== 'identity')) {
      expect(await app.database.all(`SELECT * FROM ${table}`)).toEqual([]);
    }
    const after = await identityOf();
    expect(after).toMatchObject({ registered: false });
    expect(after.deviceId).not.toBe(before.deviceId);
    expect(openState()).toMatchObject({ runner: null, syncOff: 'quiet', deletePending: false });

    // The old sync is over, and the new identity stays quiet.
    const calls = server.calls.length;
    runner!.requestSync();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(server.calls).toHaveLength(calls);

    // The next name registers the new person, with a new token.
    await setName(app.database, 'Bo');
    await until(() => [...server.persons.values()][0]?.name === 'Bo', 'the new name arrived');
    expect([...server.persons.keys()]).toEqual([after.personId]);
  });

  it('waits for the sync in flight before it asks the server', async () => {
    await named();
    server.slow(200);
    await setName(app.database, 'Bo');
    await until(() => callsOf().at(-1) === 'push', 'the push is on its way');
    const pushes = callsOf().filter((call) => call === 'push').length;
    expect(await app.deleteMyData()).toBe('deleted');
    const calls = callsOf();
    // The cycle in flight ended (its pull came) before the deletion's own challenge.
    const deletion = calls.lastIndexOf('deleteMe');
    expect(calls.slice(deletion - 2, deletion + 1)).toEqual(['challenge', 'token', 'deleteMe']);
    expect(calls.slice(0, deletion - 2).filter((call) => call === 'push')).toHaveLength(pushes);
    expect(calls.slice(deletion + 1)).toEqual([]);
    expect(server.persons.size).toBe(0);
  });

  it('a device that registers while the deletion waits for the sync is deleted on the server too', async () => {
    await opened();
    server.slow(40);
    await setName(app.database, 'Ana');
    // The first cycle is registering: the device's own row still says "not registered".
    await until(() => callsOf().length > 0, 'the registration is on its way');
    expect((await identityOf()).registered).toBe(false);
    expect(await app.deleteMyData()).toBe('deleted');
    expect(callsOf().slice(-3)).toEqual(['challenge', 'token', 'deleteMe']);
    expect(server.persons.size).toBe(0);
  });

  it('with the server out of reach nothing is deleted, and the sync goes on', async () => {
    await named();
    const before = await identityOf();
    server.offline(true);
    expect(await app.deleteMyData()).toBe('not-deleted');
    expect(await identityOf()).toEqual(before);
    expect(await app.database.get('SELECT name FROM me')).toEqual({ name: 'Ana' });
    expect(await isDeleteRequested(app.database)).toBe(false);
    expect(openState()).toMatchObject({ deletePending: false, syncOff: null });
    expect(openState().runner).not.toBeNull();
    server.offline(false);
    expect(server.persons.size).toBe(1);
  });

  it('a server that refuses the deletion leaves everything', async () => {
    await named();
    server.failNext('deleteMe', new ApiResponseError(500, null));
    expect(await app.deleteMyData()).toBe('not-deleted');
    expect(server.persons.size).toBe(1);
    expect(await app.database.get('SELECT name FROM me')).toEqual({ name: 'Ana' });
  });

  it('a deletion with a lost answer stays pending, keeps the sync off, and is finished by the next try', async () => {
    await named();
    const before = await identityOf();
    server.failNext('deleteMe', new ApiUnreachableError('lost'), { afterApplying: true });
    expect(await app.deleteMyData()).toBe('pending');
    expect(server.persons.size).toBe(0);
    expect(openState()).toMatchObject({
      deletePending: true,
      runner: null,
      syncOff: 'delete-pending',
    });
    // The device still holds everything, and does not register the person again.
    expect(await identityOf()).toEqual(before);
    await setName(app.database, 'Bo');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(server.persons.size).toBe(0);

    expect(await app.deleteMyData()).toBe('deleted');
    expect((await identityOf()).deviceId).not.toBe(before.deviceId);
    expect(await app.database.all('SELECT * FROM outbox')).toEqual([]);
    expect(openState()).toMatchObject({ deletePending: false, syncOff: 'quiet' });
    expect(server.persons.size).toBe(0);
  });

  it('a pending deletion that cannot reach the server stays pending', async () => {
    await named();
    server.failNext('deleteMe', new ApiUnreachableError('lost'));
    expect(await app.deleteMyData()).toBe('pending');
    server.offline(true);
    expect(await app.deleteMyData()).toBe('pending');
    expect(await isDeleteRequested(app.database)).toBe(true);
    expect(await app.database.get('SELECT name FROM me')).toEqual({ name: 'Ana' });
  });

  it('a pending deletion ends when the server still knows the device and refuses', async () => {
    await named();
    // The first request never arrived.
    server.failNext('deleteMe', new ApiUnreachableError('lost'));
    expect(await app.deleteMyData()).toBe('pending');
    server.failNext('deleteMe', new ApiResponseError(500, null));
    expect(await app.deleteMyData()).toBe('not-deleted');
    expect(await isDeleteRequested(app.database)).toBe(false);
    expect(openState()).toMatchObject({ deletePending: false, syncOff: null });
    expect(server.persons.size).toBe(1);
  });

  it('the retry at open is for the database it was planned on, never for a fixture opened meanwhile', async () => {
    await named();
    server.failNext('deleteMe', new ApiUnreachableError('lost'), { afterApplying: true });
    expect(await app.deleteMyData()).toBe('pending');
    await app.close();
    server.offline(true);

    // The fixture is asked for while the device's own database opens: its job is in the queue
    // before the retry that the opening plans.
    const again: AppData = createAppData({
      open: (fixture) => {
        if (fixture === null) again.open('named');
        return openAppDatabase(fixture);
      },
      createApi: () => server,
      deviceKeyStore: keyStore,
    });
    again.open(null);
    await until(() => {
      const state = again.state();
      return state.kind === 'open' && state.fixture === 'named';
    }, 'the fixture is open');
    expect(mockEvents.filter((event) => event.startsWith('open'))).toEqual(
      expect.arrayContaining(['open izi.db', 'open fixture-named.db']),
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(await again.database.get('SELECT name FROM me')).toEqual({ name: 'Ana' });
    await again.close();
  });

  it('a key store that fails after the rows are gone leaves a true state, and the next try works', async () => {
    server.offline(true);
    await opened();
    await setName(app.database, 'Ana');
    await until(() => openState().syncOff === null, 'the sync runs');
    const clear = jest.spyOn(keyStore, 'clear').mockRejectedValueOnce(new Error('store fault'));
    await expect(app.deleteMyData()).rejects.toThrow('store fault');
    // Nothing waits any more and the sync was stopped: the state says so.
    expect(openState()).toMatchObject({ deletePending: false, runner: null, syncOff: 'quiet' });
    expect(await app.database.all('SELECT * FROM outbox')).toEqual([]);
    clear.mockRestore();
    expect(await app.deleteMyData()).toBe('deleted');
    expect(await identityOf()).toMatchObject({ registered: false });
  });

  it('a pending deletion is finished when the app opens again', async () => {
    await named();
    const before = await identityOf();
    server.failNext('deleteMe', new ApiUnreachableError('lost'), { afterApplying: true });
    expect(await app.deleteMyData()).toBe('pending');
    await app.close();

    app.open(null);
    await until(async () => {
      const state = app.state();
      return state.kind === 'open' && !state.deletePending;
    }, 'the deletion finished');
    expect((await identityOf()).deviceId).not.toBe(before.deviceId);
    expect(await app.database.all('SELECT * FROM me')).toEqual([]);
    expect(server.persons.size).toBe(0);
  });

  it('a registered device whose key is gone clears itself and asks the server nothing', async () => {
    await named();
    await app.close();
    await keyStore.clear();
    await opened();
    const calls = server.calls.length;
    expect(await app.deleteMyData()).toBe('deleted');
    expect(server.calls).toHaveLength(calls);
    expect(openState()).toMatchObject({ keyMissing: false, syncOff: 'quiet' });
    expect((await identityOf()).registered).toBe(false);
    expect(await keyStore.load()).toHaveLength(32);
  });

  it('on a fixture it clears the fixture only', async () => {
    await named();
    const realKey = await keyStore.load();
    await opened('named');
    const calls = server.calls.length;
    expect(await app.deleteMyData()).toBe('deleted');
    expect(server.calls).toHaveLength(calls);
    expect(await app.database.all('SELECT * FROM me')).toEqual([]);
    expect(await keyStore.load()).toEqual(realKey);
    await opened(null);
    expect(await app.database.get('SELECT name FROM me')).toEqual({ name: 'Ana' });
  });

  it('rejects when no database is open', async () => {
    await expect(app.deleteMyData()).rejects.toThrow('No database is open');
  });

  it('clears every table the migrations make', async () => {
    await opened();
    const tables = await app.database.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    );
    expect(tables.map(({ name }) => name).sort()).toEqual([...DEVICE_TABLES].sort());
  });
});

describe('End the crawl', () => {
  const crawlRow = (crawlId: string) =>
    app.database.get<{ ended_at: string | null }>('SELECT ended_at FROM crawls WHERE id = ?', [
      crawlId,
    ]);

  // A crawl the server has, and whose record the device has pulled.
  async function inACrawl(): Promise<string> {
    await named();
    const crawlId = await startCrawl(app.database);
    await until(
      async () =>
        (await app.database.get('SELECT 1 FROM crawls WHERE pending_action_id IS NULL')) !== null,
      'the crawl came back',
    );
    await idle();
    return crawlId;
  }

  it('ends it on the server, writes the end on the device at once, and pulls', async () => {
    const crawlId = await inACrawl();
    const tokens = callsOf().filter((call) => call === 'token').length;
    const pulls = callsOf().filter((call) => call === 'pull').length;

    expect(await app.endCrawl(crawlId)).toBe('ended');
    const { endedAt } = server.crawls.get(crawlId)!;
    expect(endedAt).not.toBeNull();
    expect(await crawlRow(crawlId)).toEqual({ ended_at: endedAt });
    // With the sync's own token: no second sign-in.
    expect(callsOf().filter((call) => call === 'token')).toHaveLength(tokens);
    await until(
      () => callsOf().filter((call) => call === 'pull').length > pulls,
      'a pull followed the end',
    );
    await idle();
    expect(await crawlRow(crawlId)).toEqual({ ended_at: endedAt });
    // A new crawl can start.
    await expect(startCrawl(app.database)).resolves.toEqual(expect.any(String));
  });

  it('a crawl the server took, whose record has not come back yet, can be ended', async () => {
    await named();
    server.failNext('pull', new ApiResponseError(500, null));
    const crawlId = await startCrawl(app.database);
    await until(
      async () => (await app.database.all('SELECT 1 FROM outbox')).length === 0,
      'the start was taken',
    );
    // Before the sync tries again.
    await app.pauseSync();
    expect(
      await app.database.get('SELECT 1 FROM crawls WHERE pending_action_id IS NOT NULL'),
    ).not.toBeNull();

    expect(await app.endCrawl(crawlId)).toBe('ended');
    expect((await crawlRow(crawlId))?.ended_at).toBe(server.crawls.get(crawlId)!.endedAt);
  });

  it('with the server out of reach nothing ends, and the sync shows it', async () => {
    const crawlId = await inACrawl();
    server.offline(true);
    expect(await app.endCrawl(crawlId)).toBe('unreached');
    expect(await crawlRow(crawlId)).toEqual({ ended_at: null });
    expect(server.crawls.get(crawlId)!.endedAt).toBeNull();
    await until(isOffline, 'the app says it is offline');
  });

  it('an end whose answer was lost shows when the sync pulls it', async () => {
    const crawlId = await inACrawl();
    server.failNext('endCrawl', new ApiUnreachableError('lost'), { afterApplying: true });
    expect(await app.endCrawl(crawlId)).toBe('unreached');
    await until(async () => (await crawlRow(crawlId))?.ended_at != null, 'the end was pulled');
    expect(await app.endCrawl(crawlId)).toBe('ended');
  });

  it('a crawl the server no longer has is not found, and the pull takes it off the device', async () => {
    const crawlId = await inACrawl();
    server.dropFromCrawl((await identityOf()).personId, crawlId);
    expect(await app.endCrawl(crawlId)).toBe('not-found');
    await until(async () => (await crawlRow(crawlId)) === null, 'the crawl left the device');
  });

  it("gives the server's other refusals", async () => {
    const crawlId = await inACrawl();
    server.failNext('endCrawl', new ApiResponseError(403, 'not_admin'));
    expect(await app.endCrawl(crawlId)).toBe('not-admin');
    server.failNext('endCrawl', new ApiResponseError(409, 'try_again'));
    expect(await app.endCrawl(crawlId)).toBe('try-again');
    server.failNext('endCrawl', new ApiResponseError(500, null));
    expect(await app.endCrawl(crawlId)).toBe('failed');
    expect(await crawlRow(crawlId)).toEqual({ ended_at: null });
  });

  it('a token the server no longer takes is replaced, and the crawl ends', async () => {
    const crawlId = await inACrawl();
    server.expireTokens();
    expect(await app.endCrawl(crawlId)).toBe('ended');
  });

  it('asks the server nothing for a crawl the device does not have, or one that has ended', async () => {
    const crawlId = await inACrawl();
    expect(await app.endCrawl('00000000-0000-7000-8000-00000000dead')).toBe('not-found');
    expect(await app.endCrawl(crawlId)).toBe('ended');
    const calls = callsOf().filter((call) => call === 'endCrawl').length;
    expect(await app.endCrawl(crawlId)).toBe('ended');
    expect(callsOf().filter((call) => call === 'endCrawl')).toHaveLength(calls);
  });

  it('rejects for a crawl that was never sent: that one is discarded', async () => {
    hasApi = false;
    await opened();
    const crawlId = await startCrawl(app.database);
    await expect(app.endCrawl(crawlId)).rejects.toThrow('has not been sent yet');
  });

  it('works while the sync is paused', async () => {
    const crawlId = await inACrawl();
    await app.pauseSync();
    expect(await app.endCrawl(crawlId)).toBe('ended');
    expect(server.crawls.get(crawlId)!.endedAt).not.toBeNull();
  });

  it('a fixture has no server to ask', async () => {
    await opened('in-a-crawl');
    const row = await app.database.get<{ id: string }>('SELECT id FROM crawls');
    expect(await app.endCrawl(row!.id)).toBe('off');
    expect(server.calls).toEqual([]);
    expect(await crawlRow(row!.id)).toEqual({ ended_at: null });
  });

  it('a delete asked for during an end waits for it', async () => {
    const crawlId = await inACrawl();
    server.slow(30);
    const ending = app.endCrawl(crawlId);
    const deleting = app.deleteMyData();
    expect(await ending).toBe('ended');
    expect(await deleting).toBe('deleted');
    expect(await app.database.all('SELECT * FROM crawls')).toEqual([]);
  });

  it('rejects when no database is open', async () => {
    await expect(app.endCrawl('x')).rejects.toThrow('No database is open');
  });
});

describe('the connection', () => {
  it("follows the system's word with no sync running, and stops when the app's data closes", async () => {
    expect(await opened()).toMatchObject({ runner: null, syncOff: 'quiet' });
    systemSays(false);
    expect(isOffline()).toBe(true);
    systemSays(true);
    expect(isOffline()).toBe(false);
    await app.close();
    expect(mockNetworkListeners.size).toBe(0);
  });

  it('a sync that stopped after the API did not answer does not leave the app offline', async () => {
    await named();
    server.failNext('deleteMe', new ApiUnreachableError('lost'), { afterApplying: true });
    server.offline(true);
    openState().runner!.requestSync();
    await until(() => isOffline(), 'the sync saw the API not answering');
    server.offline(false);
    expect(await app.deleteMyData()).toBe('pending');
    // No sync runs now, so nothing would ever say the API is back.
    expect(openState()).toMatchObject({ runner: null, syncOff: 'delete-pending' });
    expect(isOffline()).toBe(false);
  });
});

describe('the sync, from Dev → Sync', () => {
  it('pauses and starts again', async () => {
    await named();
    const first = openState().runner;
    await app.pauseSync();
    expect(openState()).toMatchObject({ runner: null, syncOff: 'paused' });
    const calls = server.calls.length;
    await setName(app.database, 'Bo');
    first!.requestSync();
    app.requestSync();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(server.calls).toHaveLength(calls);

    await app.startSyncNow();
    expect(openState().runner).not.toBeNull();
    await until(() => [...server.persons.values()][0]?.name === 'Bo', 'the name arrived');
  });

  it('starting it ends the quiet: the device registers', async () => {
    await opened();
    await app.startSyncNow();
    await until(() => server.persons.size === 1, 'the device registered');
  });

  it('requestSync asks the running sync for one more cycle', async () => {
    await named();
    const calls = server.calls.length;
    app.requestSync();
    await until(() => server.calls.length > calls, 'a cycle ran');
  });
});

describe('a call that needs a connection', () => {
  const pullsMade = () => callsOf().filter((call) => call === 'pull').length;

  async function inACrawl(): Promise<string> {
    await named();
    const crawlId = await startCrawl(app.database);
    await until(
      async () => (await app.database.get('SELECT 1 FROM crawl_details')) !== null,
      'the crawl came back',
    );
    await idle();
    return crawlId;
  }

  const rename = (crawlId: string, name: string | null) =>
    app.call((api, token) => api.changeCrawlSettings(token, crawlId, { name }));

  it('asks with the token of the sync, then syncs, and only then answers', async () => {
    const crawlId = await inACrawl();
    const tokens = callsOf().filter((call) => call === 'token').length;
    const pulls = pullsMade();

    expect(await rename(crawlId, 'Stag night')).toEqual({ kind: 'ok', value: {}, synced: true });
    // The device wrote nothing itself: the name is there because the pull brought it.
    expect(await app.database.get('SELECT name FROM crawls WHERE id = ?', [crawlId])).toEqual({
      name: 'Stag night',
    });
    expect(pullsMade()).toBeGreaterThan(pulls);
    expect(callsOf().filter((call) => call === 'token')).toHaveLength(tokens);
  });

  it('answers ok and not synced when the sync after it fails: the change is made', async () => {
    const crawlId = await inACrawl();
    server.failNext('pull', new ApiResponseError(500, null));
    expect(await rename(crawlId, 'Stag night')).toEqual({ kind: 'ok', value: {}, synced: false });
    expect(server.crawls.get(crawlId)!.name).toBe('Stag night');
    expect(await app.database.get('SELECT name FROM crawls WHERE id = ?', [crawlId])).toEqual({
      name: null,
    });
  });

  it('answers ok and not synced while the sync is paused', async () => {
    const crawlId = await inACrawl();
    await app.pauseSync();
    expect(await rename(crawlId, 'Stag night')).toEqual({ kind: 'ok', value: {}, synced: false });
  });

  it('with no answer it is unreached, and the sync tries to find out', async () => {
    const crawlId = await inACrawl();
    const pulls = pullsMade();
    server.failNext('changeCrawlSettings', new ApiUnreachableError('lost'), {
      afterApplying: true,
    });
    expect(await rename(crawlId, 'Stag night')).toEqual({ kind: 'unreached' });
    await until(() => pullsMade() > pulls, 'a pull followed');
    await until(
      async () =>
        (await app.database.get<{ name: string | null }>('SELECT name FROM crawls'))!.name ===
        'Stag night',
      'the change that was made all the same arrived',
    );
  });

  it("gives the server's refusal with its status and code, and a pull follows", async () => {
    const crawlId = await inACrawl();
    const pulls = pullsMade();
    server.failNext('changeCrawlSettings', new ApiResponseError(409, 'try_again'));
    expect(await rename(crawlId, 'x')).toEqual({ kind: 'refused', status: 409, code: 'try_again' });
    server.failNext('changeCrawlSettings', new ApiResponseError(500, null));
    expect(await rename(crawlId, 'x')).toEqual({ kind: 'refused', status: 500, code: null });
    await until(() => pullsMade() > pulls, 'a pull followed');
  });

  it('a token the server no longer takes is replaced', async () => {
    const crawlId = await inACrawl();
    server.expireTokens();
    expect((await rename(crawlId, 'Stag night')).kind).toBe('ok');
  });

  it('a device that never registered registers for it', async () => {
    await opened();
    expect(server.calls).toEqual([]);
    const outcome = await app.call((api, token) =>
      api.changeCrawlSettings(token, '00000000-0000-7000-8000-00000000dead', {}),
    );
    expect(outcome).toEqual({ kind: 'refused', status: 404, code: 'crawl_not_found' });
    expect(callsOf()).toContain('registerDevice');
    expect(openState().runner).not.toBeNull();
  });

  it('a fixture, or an app with no API address, has no server to ask', async () => {
    await opened('in-a-crawl');
    const make = jest.fn();
    expect(await app.call(make)).toEqual({ kind: 'off' });
    expect(make).not.toHaveBeenCalled();
    expect(server.calls).toEqual([]);
  });

  it('rejects for a fault of the app itself, and when no database is open', async () => {
    await expect(app.call(async () => 1)).rejects.toThrow('No database is open');
    await named();
    await expect(
      app.call(async () => {
        throw new TypeError('a bug');
      }),
    ).rejects.toThrow('a bug');
  });

  it('with thenSync off, an answer is not followed by a sync: the call changed nothing', async () => {
    await named();
    const { code } = server.crawlOf('Cita');
    const pulls = pullsMade();
    const outcome = await app.call((api, token) => api.lookUpInvite(token, { code }), {
      thenSync: false,
    });
    expect(outcome).toMatchObject({ kind: 'ok', synced: false, value: { crawl: {} } });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(pullsMade()).toBe(pulls);
  });

  it('a delete asked for during the call runs after it, and both end well', async () => {
    const crawlId = await inACrawl();
    server.slow(30);
    const calling = rename(crawlId, 'Stag night');
    const deleting = app.deleteMyData();
    expect(await calling).toMatchObject({ kind: 'ok' });
    expect(await deleting).toBe('deleted');
    expect(server.crawls.get(crawlId)).toBeUndefined();
  });
});

describe('syncNow', () => {
  const nameOnServer = () => [...server.persons.values()].map(({ name }) => name);

  it('sends what waits and says that it did', async () => {
    await named();
    await app.pauseSync();
    await app.startSyncNow();
    await idle();
    server.offline(true);
    await setName(app.database, 'Anja');
    await until(() => openState().runner?.status().kind === 'waiting-to-retry', 'the push failed');
    server.offline(false);
    expect(await app.syncNow()).toBe(true);
    expect(nameOnServer()).toEqual(['Anja']);
  });

  it('a device that never registered registers for it', async () => {
    await opened();
    expect(server.calls).toEqual([]);
    expect(await app.syncNow()).toBe(true);
    expect(callsOf()).toContain('registerDevice');
  });

  it('is false when the cycle fails, in a fixture, while paused and with nothing open', async () => {
    await named();
    server.offline(true);
    expect(await app.syncNow()).toBe(false);
    server.offline(false);
    await app.pauseSync();
    expect(await app.syncNow()).toBe(false);
    await opened('named');
    expect(await app.syncNow()).toBe(false);
    await app.close();
    expect(await app.syncNow()).toBe(false);
  });
});

describe('a poll', () => {
  it('runs a cycle while the sync is idle, and nothing without a sync', async () => {
    await opened();
    app.poll();
    expect(server.calls).toEqual([]);
    await app.close();
    app.poll();

    await named();
    const pulls = callsOf().filter((call) => call === 'pull').length;
    app.poll();
    await until(
      () => callsOf().filter((call) => call === 'pull').length === pulls + 1,
      'the poll pulled',
    );
    await idle();
  });
});
