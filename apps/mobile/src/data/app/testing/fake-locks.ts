import type { Locks } from '../tab-hold';

// The browser's Web Locks for tests, as far as tab-hold.ts uses them: exclusive locks, `steal`,
// `ifAvailable` and `signal`. One FakeBrowser is one site in one browser; each tab() is a browser tab, and
// closing it lets its locks go, as the browser does.
export type FakeTab = Locks & { close(): void };
export type FakeBrowser = { tab(): FakeTab; holderOf(name: string): FakeTab | null };

type Request = {
  tab: FakeTab;
  callback: (lock: unknown) => Promise<unknown>;
  resolve(value: unknown): void;
  reject(error: unknown): void;
  // Set once the lock is given; cleared when it is let go or taken away.
  isHolder: boolean;
};

function abortError(message: string): Error {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

export function createFakeBrowser(): FakeBrowser {
  const holders = new Map<string, Request>();
  const queues = new Map<string, Request[]>();

  function queueOf(name: string): Request[] {
    let queue = queues.get(name);
    if (!queue) queues.set(name, (queue = []));
    return queue;
  }

  function grant(name: string, request: Request): void {
    holders.set(name, request);
    request.isHolder = true;
    // The browser calls back in a task of its own, never inside request().
    void Promise.resolve()
      .then(() => (request.isHolder ? request.callback({ name }) : undefined))
      .then(
        (value) => {
          if (!request.isHolder) return;
          release(name, request);
          request.resolve(value);
        },
        (error: unknown) => {
          if (!request.isHolder) return;
          release(name, request);
          request.reject(error);
        },
      );
  }

  function release(name: string, request: Request): void {
    request.isHolder = false;
    if (holders.get(name) !== request) return;
    holders.delete(name);
    const next = queueOf(name).shift();
    if (next) grant(name, next);
  }

  return {
    holderOf: (name) => holders.get(name)?.tab ?? null,
    tab() {
      let isClosed = false;
      const tab: FakeTab = {
        request(name, options, callback) {
          if (isClosed) return Promise.reject(new Error('The tab is closed'));
          if ((options.steal || options.ifAvailable) && options.signal) {
            return Promise.reject(
              new Error('signal cannot be used together with steal or ifAvailable'),
            );
          }
          return new Promise((resolve, reject) => {
            const request: Request = { tab, callback, resolve, reject, isHolder: false };
            const { signal } = options;
            if (signal?.aborted) {
              reject(abortError('The request was aborted'));
              return;
            }
            if (options.steal) {
              const holder = holders.get(name);
              if (holder) {
                holder.isHolder = false;
                holders.delete(name);
                holder.reject(abortError('The lock was stolen'));
              }
              grant(name, request);
              return;
            }
            signal?.addEventListener('abort', () => {
              const queue = queueOf(name);
              const at = queue.indexOf(request);
              if (at < 0) return;
              queue.splice(at, 1);
              reject(abortError('The request was aborted'));
            });
            if (options.ifAvailable && holders.has(name)) {
              void Promise.resolve()
                .then(() => callback(null))
                .then(resolve, reject);
              return;
            }
            if (holders.has(name)) queueOf(name).push(request);
            else grant(name, request);
          });
        },
        close() {
          isClosed = true;
          for (const queue of queues.values()) {
            for (let i = queue.length - 1; i >= 0; i--)
              if (queue[i]!.tab === tab) queue.splice(i, 1);
          }
          for (const [name, holder] of [...holders]) if (holder.tab === tab) release(name, holder);
        },
      };
      return tab;
    },
  };
}
