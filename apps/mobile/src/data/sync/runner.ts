import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import type { Database } from '../db/types';
import { IdentityKeyMissingError } from '../identity/identity';
import type { KeyStore } from '../identity/key-store';
import { isSystemOnline, onOnlineChange, setApiReachable, watchSystemConnection } from '../online';
import { hasWaiting } from '../outbox/outbox';
import { ApiResponseError, ApiUnreachableError, type SyncApi } from './api';
import type { PullScope } from './pull';
import { createSession, type Session } from './session';
import { syncOnce } from './sync-once';

// The pause after each failed cycle in a row. The last one repeats.
export const RETRY_PAUSES_MS = [2000, 5000, 15000, 30000, 60000] as const;

export type SyncStatus =
  | { kind: 'idle' }
  | { kind: 'syncing' }
  | { kind: 'waiting-to-retry' }
  | { kind: 'stopped'; reason: string };

export type SyncRunner = {
  // At once. During a cycle: once more after it, if something is waiting to be sent then.
  // With `always`, once more after it whatever is waiting: for a change made on the server
  // during the cycle, which its pull may have asked for too early to see.
  requestSync(opts?: { always?: boolean }): void;
  // One cycle now, and whether it ended well: true when a cycle that began after this call has
  // pushed and pulled. False at once when no cycle can start (no connection, a runner that has
  // stopped trying or was stopped for good), and false when that cycle fails, or the one in
  // flight does, since none follows a failure. It never waits for a retry. For what must show
  // right after a direct call changed something on the server.
  syncNow(): Promise<boolean>;
  // For a screen that waits for others' changes, every few seconds: one cycle whose pull asks
  // only for the crawls that are on, and only when the runner is idle. Not during a cycle, not
  // while it waits to retry (a poll never shortens that pause) and not when it has stopped.
  poll(): void;
  // The same object until it changes.
  status(): SyncStatus;
  onStatus(listener: () => void): () => void;
  // For good: no more cycles, and the timer and the listeners are removed. The promise settles
  // when the cycle in flight has ended: only then is the database free of the sync.
  stop(): Promise<void>;
};

const IDLE: SyncStatus = { kind: 'idle' };
const SYNCING: SyncStatus = { kind: 'syncing' };
const WAITING_TO_RETRY: SyncStatus = { kind: 'waiting-to-retry' };

// Why trying again by itself would not help, or null when it may.
function stopReason(error: unknown): string | null {
  if (error instanceof IdentityKeyMissingError) return "The device's key is missing";
  if (error instanceof ApiResponseError && error.status === 409) return error.code ?? error.message;
  return null;
}

// Decides when the device syncs, one cycle at a time: now, when the app returns to the foreground,
// when the connection comes back, when an action is added, on demand, and after a failure.
export function startSync(deps: {
  database: Database;
  api: SyncApi;
  keyStore: KeyStore;
  // The session to use, when something else makes calls for the same identity (ending a crawl):
  // the two then share one registration and one token.
  session?: Session;
}): SyncRunner {
  const { database, api } = deps;
  const session = deps.session ?? createSession(deps);
  const statusListeners = new Set<() => void>();
  let status = IDLE;
  let isEnded = false;
  let isRunning = false;
  let isOneMoreWanted = false;
  // One more cycle, also with nothing waiting.
  let isOneMoreForced = false;
  let failedCycles = 0;
  let nextPause = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // The cycle in flight, or the last one. It never rejects.
  let cycle: Promise<void> = Promise.resolve();
  // Who waits for a cycle's end (syncNow): for the one in flight, and for the one after it.
  let waitingForThis: ((endedWell: boolean) => void)[] = [];
  let waitingForNext: ((endedWell: boolean) => void)[] = [];

  function answer(waiters: ((endedWell: boolean) => void)[], endedWell: boolean): void {
    for (const resolve of waiters.splice(0)) resolve(endedWell);
  }

  function setStatus(next: SyncStatus): void {
    if (next === status) return;
    status = next;
    for (const listener of [...statusListeners]) {
      try {
        listener();
      } catch {
        // A listener's fault must not stall the sync, and the runner does not log.
      }
    }
  }

  function cancelTimer(): void {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }

  function trigger(always = false): void {
    // Not remembered with no connection: its return is a trigger.
    if (isEnded || !isSystemOnline()) return;
    if (isRunning) {
      isOneMoreWanted = true;
      if (always) isOneMoreForced = true;
      return;
    }
    cancelTimer();
    cycle = runCycle();
  }

  async function runCycle(scope: PullScope = 'all'): Promise<void> {
    isRunning = true;
    // Whoever asked before this cycle began is answered by it.
    waitingForThis = waitingForNext;
    waitingForNext = [];
    setStatus(SYNCING);
    try {
      await syncOnce({ database, api, session, scope });
    } catch (error) {
      if (!isEnded) endFailed(error);
      return;
    }
    if (!isEnded) await endWell();
  }

  async function endWell(): Promise<void> {
    nextPause = 0;
    setApiReachable(true);
    answer(waitingForThis, true);
    // Still running while it looks, so a trigger meanwhile makes it look once more.
    while (isOneMoreWanted) {
      isOneMoreWanted = false;
      const isForced = isOneMoreForced;
      isOneMoreForced = false;
      const isWaiting = isForced || (await isAnyWaiting());
      if (isEnded) return;
      if (isWaiting && isSystemOnline()) {
        cycle = runCycle();
        return;
      }
    }
    isRunning = false;
    // The cycle they waited for did not start: the connection went meanwhile.
    answer(waitingForNext, false);
    setStatus(IDLE);
  }

  function endFailed(error: unknown): void {
    // One more now would hammer an API that fails: the pause decides.
    isRunning = isOneMoreWanted = isOneMoreForced = false;
    // Also who waits for the next one: no cycle follows a failure until the pause has passed.
    answer(waitingForThis, false);
    answer(waitingForNext, false);
    failedCycles += 1;
    const pause = RETRY_PAUSES_MS[nextPause];
    nextPause = Math.min(nextPause + 1, RETRY_PAUSES_MS.length - 1);
    const reason = stopReason(error);
    if (reason !== null) {
      setStatus({ kind: 'stopped', reason });
    } else if (isSystemOnline()) {
      timer = setTimeout(() => trigger(), pause);
      setStatus(WAITING_TO_RETRY);
    } else {
      // The connection coming back runs the next one.
      setStatus(IDLE);
    }
    if (error instanceof ApiUnreachableError) setApiReachable(false);
    else if (error instanceof ApiResponseError) setApiReachable(true);
  }

  // A database that cannot be read may hold something: the next cycle fails on it and pauses.
  const isAnyWaiting = () => hasWaiting(database).catch(() => true);

  async function onOutboxWrite(): Promise<void> {
    const failedBefore = failedCycles;
    const isWaiting = await isAnyWaiting();
    // A cycle that failed meanwhile has set its pause, which covers this write too.
    if (isWaiting && failedCycles === failedBefore) trigger();
  }

  let wasOnline = isSystemOnline();
  function onConnection(): void {
    const isOnline = isSystemOnline();
    if (isOnline === wasOnline) return;
    wasOnline = isOnline;
    if (isOnline) {
      trigger();
    } else if (timer !== null) {
      cancelTimer();
      setStatus(IDLE);
    }
  }

  const appState = AppState.addEventListener('change', (state) => {
    if (state === 'active') trigger();
  });
  const removers = [
    onOnlineChange(onConnection),
    watchSystemConnection(),
    database.onChange((tables) => {
      if (tables.has('outbox')) void onOutboxWrite();
    }),
    () => appState.remove(),
  ];
  trigger();

  function syncNow(): Promise<boolean> {
    if (isEnded || !isSystemOnline() || status.kind === 'stopped') return Promise.resolve(false);
    return new Promise((resolve) => {
      waitingForNext.push(resolve);
      trigger(true);
    });
  }

  function poll(): void {
    if (isEnded || isRunning || status !== IDLE || !isSystemOnline()) return;
    cycle = runCycle('live');
  }

  return {
    requestSync: (opts) => trigger(opts?.always === true),
    syncNow,
    poll,
    status: () => status,
    onStatus(listener) {
      statusListeners.add(listener);
      return () => {
        statusListeners.delete(listener);
      };
    },
    stop() {
      if (!isEnded) {
        isEnded = true;
        cancelTimer();
        removers.forEach((remove) => remove());
        statusListeners.clear();
        // The cycle in flight may still end well, but nobody is told: its database is closing.
        answer(waitingForThis, false);
        answer(waitingForNext, false);
      }
      // No cycle starts once it has ended, so the one in flight is the last.
      return cycle;
    },
  };
}

export function useSyncStatus(runner: SyncRunner): SyncStatus {
  return useSyncExternalStore(runner.onStatus, runner.status, runner.status);
}
