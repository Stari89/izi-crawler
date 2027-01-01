// The web only: one browser tab has the app's data at a time, and the newest tab wins. The
// browser gives a database file to one tab, so a tab that opens the app takes the data from the
// tab that had it, and that one closes its database and says so.
//
// The tabs find each other through the browser's Web Locks (navigator.locks), with two locks:
// - TAB_LOCK says which tab has the data. It is taken with `steal`, so the newest tab gets it at
//   once and the tab that had it is told (its request rejects).
// - FILES_LOCK is held for as long as a tab may have a database file open, and asked for in the
//   ordinary, queued way: the newest tab opens its database only when the one before has closed
//   its own.
// A tab that is closed or crashes lets go of both by itself, so no tab has to say goodbye.

import { isWeb } from '@/theme/platform';

export const TAB_LOCK = 'izi-data-tab';
export const FILES_LOCK = 'izi-data-files';

// The part of the browser's LockManager that is used here.
export type Locks = {
  request(
    name: string,
    options: { steal?: boolean; ifAvailable?: boolean; signal?: AbortSignal },
    // `lock` is null only for an `ifAvailable` request that found the lock held.
    callback: (lock: unknown) => Promise<unknown>,
  ): Promise<unknown>;
};

export type Held = {
  // Settles when a newer tab took the data. This tab must then close its database and call
  // release(): the newer tab waits for that.
  readonly lost: Promise<void>;
  // Lets go of everything, once this tab's database is closed. Safe to call twice.
  release(): void;
};

export type TabHold = {
  // Takes the app's data for this tab, from whichever tab has it, and waits until that tab has
  // closed its database. Null when a still newer tab took the data while this one waited.
  // With `onlyIfFree` it takes the data only when no tab has it, and is null otherwise: for a
  // tab that takes the data back by itself, which must never take it from a tab in use.
  // Aborting `signal` while this waits gives the taking up: what it got so far is let go at
  // once and the answer is null. It does nothing once the answer is there. A taking that was
  // no `onlyIfFree` has told the tab that had the data by then: that tab closes its database,
  // and takes the data back by itself when it finds it free.
  take(opts?: { onlyIfFree?: boolean; signal?: AbortSignal }): Promise<Held | null>;
  // Resolves when no tab has the data (the tab that took it was closed, or is being loaded
  // again). Rejects when `signal` is aborted first, or when a tab took the data in the moment
  // this one looked.
  whenFree(signal: AbortSignal): Promise<void>;
};

type Deferred<T> = { promise: Promise<T>; resolve(value: T): void; reject(error: unknown): void };

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function isAbort(error: unknown): boolean {
  return (error as { name?: unknown } | null)?.name === 'AbortError';
}

export function createLocksTabHold(locks: Locks): TabHold {
  return {
    async take(opts) {
      // Given up before it began: nothing is asked of the browser, so no tab loses anything.
      if (opts?.signal?.aborted) return null;
      const lost = deferred<void>();
      const tabGranted = deferred<boolean>();
      const stopWaitingForFiles = new AbortController();
      let hasTab = false;
      let isLost = false;
      let releaseTab: (() => void) | undefined;
      let releaseFiles: (() => void) | undefined;
      // The caller gave the taking up (its signal). The browser takes no signal with `steal`
      // or `ifAvailable`, so the lock for the tab is let go by hand.
      const signal = opts?.signal;
      let isGivenUp = false;
      const giveUp = () => {
        isGivenUp = true;
        stopWaitingForFiles.abort();
        releaseFiles?.();
        releaseTab?.();
      };
      signal?.addEventListener('abort', giveUp);

      locks
        .request(TAB_LOCK, opts?.onlyIfFree ? { ifAvailable: true } : { steal: true }, (lock) => {
          if (lock === null || isGivenUp) {
            tabGranted.resolve(false);
            return Promise.resolve();
          }
          hasTab = true;
          tabGranted.resolve(true);
          return new Promise<void>((resolve) => (releaseTab = resolve));
        })
        .then(
          () => undefined,
          (error: unknown) => {
            // An abort is a newer tab's steal: the only way these requests are aborted.
            // It can come before the browser got to call back. Anything else before that is
            // the browser refusing the request itself.
            if (!hasTab && !isAbort(error)) {
              tabGranted.reject(error);
              return;
            }
            isLost = true;
            stopWaitingForFiles.abort();
            lost.resolve();
            tabGranted.resolve(false);
          },
        );
      if (!(await tabGranted.promise) || isGivenUp) {
        signal?.removeEventListener('abort', giveUp);
        releaseTab?.();
        return null;
      }

      const filesGranted = deferred<boolean>();
      locks
        .request(FILES_LOCK, { signal: stopWaitingForFiles.signal }, () => {
          // Given up in the moment the browser gave the files: they go back at once.
          if (isGivenUp) {
            filesGranted.resolve(false);
            return Promise.resolve();
          }
          filesGranted.resolve(true);
          return new Promise<void>((resolve) => (releaseFiles = resolve));
        })
        .then(
          () => undefined,
          (error: unknown) => {
            if (isLost || isGivenUp) filesGranted.resolve(false);
            else filesGranted.reject(error);
          },
        );

      let hasFiles: boolean;
      try {
        hasFiles = await filesGranted.promise;
      } catch (error) {
        releaseTab?.();
        throw error;
      } finally {
        signal?.removeEventListener('abort', giveUp);
      }
      if (!hasFiles || isGivenUp) {
        // Given up: nothing is kept. (Lost: the browser took the tab's lock already.)
        if (isGivenUp) {
          releaseFiles?.();
          releaseTab?.();
        }
        return null;
      }

      return {
        lost: lost.promise,
        release() {
          releaseFiles?.();
          releaseTab?.();
        },
      };
    },

    async whenFree(signal) {
      // Granted only when no tab holds it, and let go at once: take() is what holds it.
      await locks.request(TAB_LOCK, { signal }, async () => undefined);
    },
  };
}

// The browser's own locks; null where the rule does not apply. On the phones nothing else can
// open the app's files. (Asked by platform, not by whether `navigator.locks` exists: Node has
// one too, so Jest would find it.) A page the browser does not trust (plain http on another
// machine) has no locks, and no file storage for the database either: there the open fails as
// it would have.
export function browserTabHold(): TabHold | null {
  if (!isWeb) return null;
  const locks = (globalThis as { navigator?: { locks?: Locks } }).navigator?.locks;
  if (!locks || typeof locks.request !== 'function') return null;
  return createLocksTabHold({
    request: (name, options, callback) => locks.request(name, options, callback),
  });
}
