import { act, renderHook } from '@testing-library/react-native';
import { addNetworkStateListener, getNetworkStateAsync } from 'expo-network';
import { AppState, type AppStateStatus } from 'react-native';

import { resetClock } from '../clock';
import { migrate } from '../db/migrate';
import { migrations } from '../db/migrations';
import { createTestDatabase } from '../db/testing/test-database';
import type { Database } from '../db/types';
import { ensureIdentity } from '../identity/identity';
import { createMemoryKeyStore, type KeyStore } from '../identity/key-store';
import { resetIdSource } from '../ids';
import { setName } from '../me';
import { isOffline, onOnlineChange, resetOnline, setSystemOnline } from '../online';
import { pinClockAndIds } from '../testing/device-database';
import { ApiResponseError, type SyncApi } from './api';
import { RETRY_PAUSES_MS, startSync, type SyncRunner, useSyncStatus } from './runner';
import { createSession } from './session';
import { createFakeServer, type FakeServer } from './testing/fake-server';

jest.mock('expo-crypto', () => jest.requireActual('../testing/expo-crypto-node'));
jest.mock('expo-network', () => ({
  NetworkStateType: { UNKNOWN: 'UNKNOWN' },
  getNetworkStateAsync: jest.fn(),
  addNetworkStateListener: jest.fn(),
}));

let db: Database;
let server: FakeServer;
let keyStore: KeyStore;
let runner: SyncRunner | null;
let appStateListeners: Set<(state: AppStateStatus) => void>;
const removeNetworkListener = jest.fn();

beforeEach(async () => {
  jest.useFakeTimers();
  pinClockAndIds();
  db = createTestDatabase();
  await migrate(db, migrations);
  keyStore = createMemoryKeyStore();
  await ensureIdentity(db, keyStore);
  server = createFakeServer();
  runner = null;

  removeNetworkListener.mockClear();
  jest.mocked(getNetworkStateAsync).mockResolvedValue({});
  jest.mocked(addNetworkStateListener).mockReturnValue({ remove: removeNetworkListener });
  appStateListeners = new Set();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    const onChange = listener as (state: AppStateStatus) => void;
    appStateListeners.add(onChange);
    return { remove: () => appStateListeners.delete(onChange) } as ReturnType<
      typeof AppState.addEventListener
    >;
  });
});

afterEach(async () => {
  runner?.stop();
  await settle();
  jest.useRealTimers();
  jest.restoreAllMocks();
  resetOnline();
  resetClock();
  resetIdSource();
  await db.close();
});

const advance = (ms: number) => jest.advanceTimersByTimeAsync(ms);
// Everything that needs no timer ends.
const settle = () => advance(0);
const start = () => (runner = startSync({ database: db, api: server, keyStore }));
async function startAndSettle() {
  const started = start();
  await settle();
  return started;
}
const setAppState = (state: AppStateStatus) =>
  [...appStateListeners].forEach((listener) => listener(state));
// A cycle that gets through ends with one pull. One that is offline makes one call of any kind.
const count = (call: keyof SyncApi) => server.calls.filter((made) => made.call === call).length;
const waiting = () => db.all("SELECT id FROM outbox WHERE status = 'waiting'");

describe('the triggers', () => {
  it('starting runs a cycle', async () => {
    const { status } = start();
    expect(status()).toEqual({ kind: 'syncing' });
    await settle();
    expect(count('pull')).toBe(1);
    expect(status()).toEqual({ kind: 'idle' });
  });

  it('returning to the foreground runs a cycle', async () => {
    await startAndSettle();
    setAppState('background');
    await settle();
    expect(count('pull')).toBe(1);
    setAppState('active');
    await settle();
    expect(count('pull')).toBe(2);
  });

  it('the connection coming back runs a cycle', async () => {
    await startAndSettle();
    setSystemOnline(false);
    await settle();
    expect(count('pull')).toBe(1);
    setSystemOnline(true);
    await settle();
    expect(count('pull')).toBe(2);
  });

  it('requestSync runs a cycle', async () => {
    const { requestSync } = await startAndSettle();
    requestSync();
    await settle();
    expect(count('pull')).toBe(2);
  });

  it('an action made while idle is sent without anyone asking', async () => {
    await startAndSettle();
    await setName(db, 'Ana');
    await settle();
    expect(count('push')).toBe(1);
    expect(await waiting()).toEqual([]);
  });

  it('an action made during a cycle is sent by one more cycle', async () => {
    await startAndSettle();
    server.slow(100);
    runner!.requestSync();
    await settle();
    // The push is over, and the pull waits for its answer.
    expect(count('pull')).toBe(2);
    await setName(db, 'Ana');
    await settle();
    expect(count('push')).toBe(0);
    await advance(1000);
    expect(count('push')).toBe(1);
    expect(await waiting()).toEqual([]);
  });

  it('two triggers at once run one cycle', async () => {
    const { requestSync, status } = await startAndSettle();
    requestSync();
    setAppState('active');
    await settle();
    expect(count('pull')).toBe(2);

    // Nothing is waiting when the cycle ends, so no trigger during it runs a second one.
    server.slow(100);
    requestSync();
    await advance(50);
    requestSync();
    setAppState('active');
    setSystemOnline(false);
    setSystemOnline(true);
    await advance(50);
    expect(status()).toEqual({ kind: 'idle' });
    await advance(120_000);
    expect(count('pull')).toBe(3);
  });

  it('asked with `always` during a cycle, one more runs with nothing waiting', async () => {
    const { requestSync, status } = await startAndSettle();
    server.slow(100);
    requestSync();
    await advance(50);
    requestSync({ always: true });
    requestSync();
    await advance(120_000);
    expect(count('pull')).toBe(3);
    expect(status()).toEqual({ kind: 'idle' });

    // While idle it is one cycle, as without it.
    requestSync({ always: true });
    await advance(120_000);
    expect(count('pull')).toBe(4);

    // It held for that one cycle only: a plain trigger during a cycle adds none again.
    requestSync();
    await advance(50);
    requestSync();
    await advance(120_000);
    expect(count('pull')).toBe(5);
  });

  it('uses the session it is given', async () => {
    const session = createSession({ database: db, api: server, keyStore });
    const withToken = jest.spyOn(session, 'withToken');
    runner = startSync({ database: db, api: server, keyStore, session });
    await settle();
    expect(count('pull')).toBe(1);
    expect(withToken).toHaveBeenCalled();
  });

  it('sending one action is one push and one pull', async () => {
    await startAndSettle();
    server.calls.length = 0;
    await setName(db, 'Ana');
    await settle();
    await advance(120_000);
    expect(server.calls.map(({ call }) => call)).toEqual(['push', 'pull']);
  });

  it('what a pull itself puts in the outbox is sent by one more cycle', async () => {
    await startAndSettle();
    await setName(db, 'Ana');
    await settle();
    const { deviceId, personId } = await ensureIdentity(db, keyStore);
    server.forgetDevice(deviceId);
    server.calls.length = 0;
    // The pull finds out, and the recovery sends the name again.
    runner!.requestSync();
    await settle();
    expect(server.persons.get(personId)).toEqual({ name: 'Ana' });
    expect(count('push')).toBe(1);
    expect(await waiting()).toEqual([]);
    const made = server.calls.length;
    await advance(120_000);
    expect(server.calls).toHaveLength(made);
  });

  it('a stop while the end of a cycle looks at the outbox runs nothing more', async () => {
    let looks = 0;
    const slowDb: Database = {
      ...db,
      async get(sql, params) {
        if (sql.includes('FROM outbox')) {
          looks += 1;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        return db.get(sql, params);
      },
    };
    server.slow(100);
    runner = startSync({ database: slowDb, api: server, keyStore });
    runner.requestSync();
    // Four calls of 100 ms, and the look has begun.
    await advance(410);
    expect(looks).toBe(1);
    await setName(db, 'Ana');
    runner.stop();
    const made = server.calls.length;
    await advance(120_000);
    expect(server.calls).toHaveLength(made);
  });

  it("the sync's own writes to the outbox do not start an endless loop", async () => {
    await startAndSettle();
    await setName(db, 'Ana');
    await settle();
    const made = server.calls.length;
    await advance(120_000);
    expect(count('push')).toBe(1);
    expect(server.calls).toHaveLength(made);
  });

  it('a refusal of the only action starts nothing more', async () => {
    await startAndSettle();
    server.refuseNext('set-name', 'name_length');
    await setName(db, 'Ana');
    await settle();
    const made = server.calls.length;
    await advance(120_000);
    expect(count('push')).toBe(1);
    expect(server.calls).toHaveLength(made);
  });

  it('a write to the outbox that leaves nothing waiting starts nothing', async () => {
    await startAndSettle();
    await db.run("DELETE FROM outbox WHERE status = 'refused'");
    await settle();
    expect(count('pull')).toBe(1);
  });
});

describe('a failed cycle', () => {
  it('is not run again by a look at the outbox that ends after it', async () => {
    // The cycle's own write starts the look, and the cycle fails before the look has its answer.
    // The push looks at the outbox first too, so a cycle that sends takes 50 ms to get there.
    const slowDb: Database = {
      ...db,
      async get(sql, params) {
        if (sql.includes('FROM outbox')) await new Promise((resolve) => setTimeout(resolve, 50));
        return db.get(sql, params);
      },
    };
    runner = startSync({ database: slowDb, api: server, keyStore });
    await advance(50);
    server.offline(true);
    const made = server.calls.length;
    await setName(db, 'Ana');
    // The look that starts the cycle, then the push's own.
    await advance(100);
    expect(server.calls).toHaveLength(made + 1);
    // The look started by the cycle's write has its answer.
    await advance(50);
    expect(server.calls).toHaveLength(made + 1);
    // The rest of the 2 s pause, then the retry's 50 ms.
    await advance(1999);
    expect(server.calls).toHaveLength(made + 1);
    await advance(1);
    expect(server.calls).toHaveLength(made + 2);
  });

  it('is retried after 2, 5, 15, 30, 60 and 60 seconds', async () => {
    expect(RETRY_PAUSES_MS).toEqual([2000, 5000, 15000, 30000, 60000]);
    server.offline(true);
    const { status } = await startAndSettle();
    let cycles = 1;
    for (const pause of [2000, 5000, 15000, 30000, 60000, 60000]) {
      expect(status()).toEqual({ kind: 'waiting-to-retry' });
      await advance(pause - 1);
      expect(server.calls).toHaveLength(cycles);
      await advance(1);
      cycles += 1;
      expect(server.calls).toHaveLength(cycles);
    }
  });

  it('a success resets the pauses', async () => {
    server.offline(true);
    const { requestSync, status } = await startAndSettle();
    await advance(2000);
    server.offline(false);
    await advance(5000);
    expect(status()).toEqual({ kind: 'idle' });

    server.offline(true);
    requestSync();
    await settle();
    const made = server.calls.length;
    await advance(1999);
    expect(server.calls).toHaveLength(made);
    await advance(1);
    expect(server.calls).toHaveLength(made + 1);
  });

  it('a trigger does not wait for the pause, and the old timer is gone', async () => {
    server.offline(true);
    const { requestSync } = await startAndSettle();
    await advance(1000);
    requestSync();
    await settle();
    expect(server.calls).toHaveLength(2);
    // The first timer would end here. The new pause is the second one.
    await advance(4999);
    expect(server.calls).toHaveLength(2);
    await advance(1);
    expect(server.calls).toHaveLength(3);
  });

  it('drops the one more cycle: the pause decides', async () => {
    server.offline(true);
    const { requestSync } = start();
    requestSync();
    await settle();
    expect(server.calls).toHaveLength(1);
    await advance(2000);
    expect(server.calls).toHaveLength(2);
  });

  it('with an action to send is not run again before the pause', async () => {
    await startAndSettle();
    server.offline(true);
    const made = server.calls.length;
    await setName(db, 'Ana');
    await settle();
    expect(server.calls).toHaveLength(made + 1);
    await advance(1999);
    expect(server.calls).toHaveLength(made + 1);
    server.offline(false);
    await advance(1);
    expect(await waiting()).toEqual([]);
  });

  it('no connection makes the app offline and the next success makes it online', async () => {
    server.offline(true);
    await startAndSettle();
    expect(isOffline()).toBe(true);
    server.offline(false);
    await advance(2000);
    expect(isOffline()).toBe(false);
  });

  it('a 500 is retried and does not make it offline', async () => {
    server.failNext('pull', new ApiResponseError(500, null));
    const { status } = await startAndSettle();
    expect(status()).toEqual({ kind: 'waiting-to-retry' });
    expect(isOffline()).toBe(false);
    await advance(2000);
    expect(count('pull')).toBe(2);
    expect(status()).toEqual({ kind: 'idle' });
  });

  it('a 500 after no connection makes it online again', async () => {
    server.offline(true);
    await startAndSettle();
    server.offline(false);
    server.failNext('pull', new ApiResponseError(500, null));
    await advance(2000);
    expect(isOffline()).toBe(false);
  });

  it('an error that is not from the API is retried and leaves the online state', async () => {
    server.offline(true);
    const { status } = await startAndSettle();
    server.offline(false);
    server.failNext('registerDevice', new Error('broken'));
    await advance(2000);
    expect(status()).toEqual({ kind: 'waiting-to-retry' });
    expect(isOffline()).toBe(true);
  });
});

describe('with the system offline', () => {
  it('nothing is sent, and the outbox is kept', async () => {
    setSystemOnline(false);
    jest.mocked(getNetworkStateAsync).mockResolvedValue({ isConnected: false });
    const { requestSync, status } = await startAndSettle();
    await setName(db, 'Ana');
    requestSync();
    setAppState('active');
    await advance(120_000);
    expect(server.calls).toEqual([]);
    expect(status()).toEqual({ kind: 'idle' });
    expect(await waiting()).toHaveLength(1);

    setSystemOnline(true);
    await settle();
    expect(await waiting()).toEqual([]);
  });

  it('a pending retry is cancelled, and the connection coming back runs a cycle', async () => {
    server.offline(true);
    const { status } = await startAndSettle();
    setSystemOnline(false);
    expect(status()).toEqual({ kind: 'idle' });
    expect(jest.getTimerCount()).toBe(0);
    await advance(120_000);
    expect(server.calls).toHaveLength(1);
    setSystemOnline(true);
    await settle();
    expect(server.calls).toHaveLength(2);
  });

  it('a running cycle fails on its own, and no retry is planned', async () => {
    server.offline(true);
    jest.mocked(getNetworkStateAsync).mockResolvedValue({ isConnected: false });
    const { status } = start();
    setSystemOnline(false);
    expect(status()).toEqual({ kind: 'syncing' });
    await settle();
    expect(status()).toEqual({ kind: 'idle' });
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('what stops the sync', () => {
  it('a 409 on registering stops the sync with no timer; requestSync tries again', async () => {
    server.failNext('registerDevice', new ApiResponseError(409, 'device_exists'));
    const { requestSync, status } = await startAndSettle();
    expect(status()).toEqual({ kind: 'stopped', reason: 'device_exists' });
    expect(isOffline()).toBe(false);
    expect(jest.getTimerCount()).toBe(0);
    await advance(120_000);
    expect(server.calls).toHaveLength(1);

    requestSync();
    await settle();
    expect(status()).toEqual({ kind: 'idle' });
  });

  it('a missing key stops it; requestSync tries again', async () => {
    const { requestSync, status } = await startAndSettle();
    const key = (await keyStore.load())!;
    await keyStore.clear();
    requestSync();
    await settle();
    expect(status()).toEqual({ kind: 'stopped', reason: "The device's key is missing" });
    expect(jest.getTimerCount()).toBe(0);

    await keyStore.save(key);
    requestSync();
    await settle();
    expect(status()).toEqual({ kind: 'idle' });
  });
});

describe('stop', () => {
  it('removes the timer and the listeners', async () => {
    server.offline(true);
    const { requestSync, status, stop } = await startAndSettle();
    expect(jest.getTimerCount()).toBe(1);
    stop();
    stop();
    expect(jest.getTimerCount()).toBe(0);
    expect(appStateListeners.size).toBe(0);
    expect(removeNetworkListener).toHaveBeenCalledTimes(1);

    const before = status();
    requestSync();
    setSystemOnline(false);
    setSystemOnline(true);
    await setName(db, 'Ana');
    await advance(120_000);
    expect(server.calls).toHaveLength(1);
    expect(status()).toBe(before);
  });

  it('ignores the result of the running cycle', async () => {
    server.offline(true);
    const { onStatus, requestSync, stop } = start();
    const listener = jest.fn();
    onStatus(listener);
    requestSync();
    stop();
    await advance(120_000);
    expect(server.calls.length).toBeLessThanOrEqual(1);
    expect(listener).not.toHaveBeenCalled();
    expect(isOffline()).toBe(false);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('wins over a look at the outbox that is still running', async () => {
    const { stop } = await startAndSettle();
    const made = server.calls.length;
    // Called right after the runner's own listener, which has just asked the database.
    db.onChange(stop);
    await setName(db, 'Ana');
    await settle();
    expect(server.calls).toHaveLength(made);
  });
});

describe('a listener that throws', () => {
  const broken = () => {
    throw new Error('broken listener');
  };

  it('on the status stops neither the others nor the next cycle', async () => {
    const { onStatus, requestSync, status } = await startAndSettle();
    const other = jest.fn();
    onStatus(broken);
    onStatus(other);
    requestSync();
    await settle();
    expect(status()).toEqual({ kind: 'idle' });
    expect(other).toHaveBeenCalledTimes(2);
    requestSync();
    await settle();
    expect(count('pull')).toBe(3);
  });

  it('on the online state stops neither the others nor the next cycle', async () => {
    server.offline(true);
    const removeBroken = onOnlineChange(broken);
    const other = jest.fn();
    const removeOther = onOnlineChange(other);
    const { requestSync, status } = await startAndSettle();
    server.offline(false);
    await advance(2000);
    expect(status()).toEqual({ kind: 'idle' });
    expect(other).toHaveBeenCalledTimes(2);
    requestSync();
    await settle();
    expect(count('pull')).toBe(2);
    removeBroken();
    removeOther();
  });
});

describe('an outbox that cannot be read', () => {
  let isBroken = false;
  const breakingDb = (): Database => {
    const check = (sql: string) => {
      if (isBroken && sql.includes('FROM outbox')) throw new Error('unreadable');
    };
    return {
      ...db,
      async get(sql, params) {
        check(sql);
        return db.get(sql, params);
      },
      async all(sql, params) {
        check(sql);
        return db.all(sql, params);
      },
    };
  };

  beforeEach(() => {
    isBroken = false;
  });

  // The push fails on the read and the pull still runs: one pull is one cycle.
  async function expectPausedRetries(pulls: number) {
    expect(runner!.status()).toEqual({ kind: 'waiting-to-retry' });
    expect(count('pull')).toBe(pulls);
    for (const [i, pause] of [2000, 5000, 15000].entries()) {
      await advance(pause - 1);
      expect(count('pull')).toBe(pulls + i);
      await advance(1);
      expect(count('pull')).toBe(pulls + i + 1);
    }
    isBroken = false;
    await advance(30_000);
    expect(runner!.status()).toEqual({ kind: 'idle' });
  }

  it('at the end of a cycle counts as waiting, and the next cycle pauses', async () => {
    runner = startSync({ database: breakingDb(), api: server, keyStore });
    await settle();
    server.slow(100);
    runner.requestSync();
    runner.requestSync();
    await settle();
    isBroken = true;
    // The waiting answer keeps its delay. Later calls have none.
    server.slow(0);
    await advance(100);
    // The second pull, which was waiting, and the one more cycle's.
    await expectPausedRetries(3);
  });

  it('after a write while idle counts as waiting, and the cycle pauses', async () => {
    runner = startSync({ database: breakingDb(), api: server, keyStore });
    await settle();
    isBroken = true;
    await db.run("DELETE FROM outbox WHERE status = 'refused'");
    await settle();
    await expectPausedRetries(2);
  });
});

describe('the status', () => {
  it('calls a listener once per change, and not after it unsubscribed', async () => {
    const { onStatus, requestSync, status } = await startAndSettle();
    const seen: string[] = [];
    const unsubscribe = onStatus(() => seen.push(status().kind));
    requestSync();
    await settle();
    expect(seen).toEqual(['syncing', 'idle']);
    expect(status()).toBe(status());
    unsubscribe();
    requestSync();
    await settle();
    expect(seen).toHaveLength(2);
  });

  it('useSyncStatus rerenders', async () => {
    const started = await startAndSettle();
    const { result } = await renderHook(() => useSyncStatus(started));
    expect(result.current).toEqual({ kind: 'idle' });
    server.offline(true);
    await act(async () => {
      started.requestSync();
      await settle();
    });
    expect(result.current).toEqual({ kind: 'waiting-to-retry' });
  });
});

describe('stop', () => {
  it('settles only when the cycle in flight has ended', async () => {
    server.slow(100);
    await setName(db, 'Ana');
    const started = start();
    await settle();
    expect(started.status().kind).toBe('syncing');
    let isStopped = false;
    void started.stop().then(() => (isStopped = true));
    await settle();
    expect(isStopped).toBe(false);
    await advance(1000);
    expect(isStopped).toBe(true);
    const calls = server.calls.length;
    await advance(120_000);
    expect(server.calls.length).toBe(calls);
  });

  it('settles at once when nothing runs, and again when called twice', async () => {
    const started = await startAndSettle();
    await advance(1000);
    await expect(started.stop()).resolves.toBeUndefined();
    await expect(started.stop()).resolves.toBeUndefined();
  });
});

describe('syncNow', () => {
  // What a promise has settled to by now, or 'open'.
  function watch(promise: Promise<boolean>): () => boolean | 'open' {
    let settled: boolean | 'open' = 'open';
    void promise.then((value) => (settled = value));
    return () => settled;
  }

  it('while idle runs one cycle and is true when it has pulled', async () => {
    const { syncNow, status } = await startAndSettle();
    const answer = watch(syncNow());
    expect(status()).toEqual({ kind: 'syncing' });
    expect(answer()).toBe('open');
    await settle();
    expect(answer()).toBe(true);
    expect(count('pull')).toBe(2);
  });

  it('during a cycle is answered by the cycle after it, not by the one in flight', async () => {
    const { syncNow, requestSync } = await startAndSettle();
    server.slow(100);
    requestSync();
    await advance(50);
    const answer = watch(syncNow());
    await advance(30);
    expect(count('pull')).toBe(2);
    expect(answer()).toBe('open');
    // The cycle in flight has ended: its pull may have asked before the change was made.
    await advance(40);
    expect(count('pull')).toBe(3);
    expect(answer()).toBe('open');
    await advance(1000);
    expect(answer()).toBe(true);
    expect(count('pull')).toBe(3);
  });

  it('each is answered by a cycle that began after it was asked', async () => {
    const { syncNow } = await startAndSettle();
    const first = watch(syncNow());
    // The first one's cycle has begun: the second waits for one more.
    const second = watch(syncNow());
    const third = watch(syncNow());
    await settle();
    expect([first(), second(), third()]).toEqual([true, true, true]);
    expect(count('pull')).toBe(3);
  });

  it('is false when its cycle fails, and does not wait for the retry', async () => {
    const { syncNow, status } = await startAndSettle();
    server.offline(true);
    const answer = watch(syncNow());
    await settle();
    expect(answer()).toBe(false);
    expect(status()).toEqual({ kind: 'waiting-to-retry' });
  });

  it('is false when the cycle in flight fails: none follows a failure', async () => {
    const { syncNow, requestSync } = await startAndSettle();
    server.slow(100);
    server.failNext('pull', new ApiResponseError(500, null));
    requestSync();
    await advance(50);
    const answer = watch(syncNow());
    await advance(1000);
    expect(answer()).toBe(false);
    expect(count('pull')).toBe(2);
  });

  it('while the runner waits to retry it runs a cycle at once', async () => {
    server.offline(true);
    const { syncNow, status } = await startAndSettle();
    expect(status()).toEqual({ kind: 'waiting-to-retry' });
    server.offline(false);
    const answer = watch(syncNow());
    await settle();
    expect(answer()).toBe(true);
    expect(status()).toEqual({ kind: 'idle' });
  });

  it('is false at once with no connection, and asks the server nothing', async () => {
    const { syncNow } = await startAndSettle();
    setSystemOnline(false);
    const made = server.calls.length;
    await expect(syncNow()).resolves.toBe(false);
    expect(server.calls).toHaveLength(made);
  });

  it('is false when the connection goes before the cycle after the one in flight', async () => {
    const { syncNow, requestSync } = await startAndSettle();
    server.slow(100);
    requestSync();
    await advance(50);
    const answer = watch(syncNow());
    jest.mocked(getNetworkStateAsync).mockResolvedValue({ isConnected: false });
    setSystemOnline(false);
    server.slow(0);
    await advance(1000);
    expect(answer()).toBe(false);
  });

  it('is false at once on a runner that has stopped trying', async () => {
    server.failNext('registerDevice', new ApiResponseError(409, 'device_exists'));
    const { syncNow, status } = await startAndSettle();
    expect(status().kind).toBe('stopped');
    const made = server.calls.length;
    await expect(syncNow()).resolves.toBe(false);
    expect(server.calls).toHaveLength(made);
  });

  it('is false at once after stop, and a stop answers whoever waits', async () => {
    const { syncNow, stop } = await startAndSettle();
    server.slow(100);
    const answer = watch(syncNow());
    await settle();
    expect(answer()).toBe('open');
    void stop();
    await settle();
    expect(answer()).toBe(false);
    await expect(syncNow()).resolves.toBe(false);
    await advance(1000);
  });
});

describe('poll', () => {
  const lastPull = () =>
    server.calls.filter(({ call }) => call === 'pull').at(-1)!.body as {
      crawls: { crawlId: string }[];
    };

  // A crawl that has ended and one that is on, both on the device.
  async function endedAndOn(): Promise<{ ended: string; on: string }> {
    const started = await startAndSettle();
    await setName(db, 'Ana');
    const { startCrawl } = jest.requireActual<typeof import('../crawls')>('../crawls');
    const ended = await startCrawl(db);
    await settle();
    server.crawlEnds(ended);
    started.requestSync();
    await settle();
    const on = await startCrawl(db);
    await settle();
    return { ended, on };
  }

  it('while idle runs one cycle, whose pull asks only for the crawls that are on', async () => {
    const { ended, on } = await endedAndOn();
    const pulls = count('pull');
    runner!.poll();
    expect(runner!.status()).toEqual({ kind: 'syncing' });
    await settle();
    expect(count('pull')).toBe(pulls + 1);
    expect(lastPull().crawls.map(({ crawlId }) => crawlId)).toEqual([on]);
    expect(runner!.status()).toEqual({ kind: 'idle' });

    // Any other trigger asks for all of them.
    runner!.requestSync();
    await settle();
    expect(
      lastPull()
        .crawls.map(({ crawlId }) => crawlId)
        .sort(),
    ).toEqual([ended, on].sort());
  });

  it('does nothing while a retry waits: the retry sends what waits', async () => {
    const { poll } = await startAndSettle();
    server.offline(true);
    await setName(db, 'Ana');
    await settle();
    server.offline(false);
    // Waiting to retry: the poll does nothing, and the pause stands.
    poll();
    await settle();
    expect(await waiting()).toHaveLength(1);
    await advance(2000);
    expect(await waiting()).toEqual([]);
  });

  it('does nothing during a cycle: no second one runs after it', async () => {
    const { poll, requestSync } = await startAndSettle();
    server.slow(100);
    requestSync();
    await advance(50);
    poll();
    poll();
    await advance(120_000);
    expect(count('pull')).toBe(2);
  });

  it('never shortens a retry pause', async () => {
    server.offline(true);
    const { poll, status } = await startAndSettle();
    expect(status()).toEqual({ kind: 'waiting-to-retry' });
    poll();
    await advance(1999);
    poll();
    expect(server.calls).toHaveLength(1);
    await advance(1);
    expect(server.calls).toHaveLength(2);
  });

  it('a poll that fails is a failed cycle: the pause keeps the next polls away', async () => {
    const { poll, status } = await startAndSettle();
    server.offline(true);
    poll();
    await settle();
    expect(status()).toEqual({ kind: 'waiting-to-retry' });
    expect(isOffline()).toBe(true);
    const made = server.calls.length;
    poll();
    await advance(1999);
    expect(server.calls).toHaveLength(made);
    server.offline(false);
    await advance(1);
    expect(status()).toEqual({ kind: 'idle' });
    expect(isOffline()).toBe(false);
  });

  it('does nothing with no connection, on a runner that stopped trying, or after stop', async () => {
    server.failNext('registerDevice', new ApiResponseError(409, 'device_exists'));
    const { poll, stop, requestSync } = await startAndSettle();
    poll();
    await settle();
    expect(server.calls).toHaveLength(1);

    requestSync();
    await settle();
    const made = server.calls.length;
    setSystemOnline(false);
    poll();
    await settle();
    expect(server.calls).toHaveLength(made);

    setSystemOnline(true);
    await settle();
    const online = server.calls.length;
    void stop();
    poll();
    await settle();
    expect(server.calls).toHaveLength(online);
  });

  it('a trigger during a poll is not lost: what waits is sent by one more cycle', async () => {
    const { poll } = await startAndSettle();
    server.slow(100);
    poll();
    await advance(50);
    await setName(db, 'Ana');
    await advance(120_000);
    expect(await waiting()).toEqual([]);
  });

  it('syncNow during a poll is answered by a full cycle after it', async () => {
    const { ended, on } = await endedAndOn();
    server.slow(100);
    runner!.poll();
    await advance(50);
    let answered: boolean | null = null;
    void runner!.syncNow().then((value) => (answered = value));
    await advance(120_000);
    expect(answered).toBe(true);
    expect(
      lastPull()
        .crawls.map(({ crawlId }) => crawlId)
        .sort(),
    ).toEqual([ended, on].sort());
  });
});
