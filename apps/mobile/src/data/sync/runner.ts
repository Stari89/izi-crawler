import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import type { Database } from '../db/types';
import { IdentityKeyMissingError } from '../identity/identity';
import type { KeyStore } from '../identity/key-store';
import { isSystemOnline, onOnlineChange, setApiReachable, watchSystemConnection } from '../online';
import { hasWaiting } from '../outbox/outbox';
import { ApiResponseError, ApiUnreachableError, type SyncApi } from './api';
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

  async function runCycle(): Promise<void> {
    isRunning = true;
    setStatus(SYNCING);
    try {
      await syncOnce({ database, api, session });
    } catch (error) {
      if (!isEnded) endFailed(error);
      return;
    }
    if (!isEnded) await endWell();
  }

  async function endWell(): Promise<void> {
    nextPause = 0;
    setApiReachable(true);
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
    setStatus(IDLE);
  }

  function endFailed(error: unknown): void {
    // One more now would hammer an API that fails: the pause decides.
    isRunning = isOneMoreWanted = isOneMoreForced = false;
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

  return {
    requestSync: (opts) => trigger(opts?.always === true),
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
      }
      // No cycle starts once it has ended, so the one in flight is the last.
      return cycle;
    },
  };
}

export function useSyncStatus(runner: SyncRunner): SyncStatus {
  return useSyncExternalStore(runner.onStatus, runner.status, runner.status);
}
