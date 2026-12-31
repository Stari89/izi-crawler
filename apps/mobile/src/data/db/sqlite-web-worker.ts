// The web only. expo-sqlite runs SQLite in a worker, and that worker keeps every database file of
// the site open for as long as it lives, whichever databases are open or closed: closing a
// database does not let another browser tab open its file. The worker lets the files go only
// when it is told to shut down, and it opens them again by itself at the next database call.
// expo-sqlite has no call for that, and keeps its worker to itself. So this file watches for the
// worker being made, and can send it the shutdown message that expo-sqlite itself sends when it
// replaces a worker.
//
// It leans on three things inside expo-sqlite (~58.0.19, web/SQLiteModule.ts and web/worker.ts):
// the worker posts { type: 'workerReady' } once it has loaded; it answers { type: 'shutdown' }
// with { type: 'workerShutdown' } after closing its files; and a worker that was shut down starts
// again at the next call. Check all three on every Expo upgrade: `e2e/tabs.spec.ts` fails when
// one of them is gone, because the second tab then cannot open the database.
//
// Import this file before expo-sqlite, so the watch is there when the worker is made.

import { isWeb } from '@/theme/platform';

type Message = { data?: { type?: unknown } | null };
type WorkerLike = {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: Message) => void): void;
  removeEventListener(type: 'message', listener: (event: Message) => void): void;
};
type WorkerClass = new (...args: never[]) => WorkerLike;
type Scope = { Worker?: WorkerClass };

// Kept on the page, not in this module: Fast Refresh evaluates the module again, and the worker
// made before that is still the one that holds the files.
const stateKey = Symbol.for('izi.sqliteWebWorkers');
type State = { workers: Set<WorkerLike>; watched: WeakSet<WorkerClass> };

function stateOf(scope: Scope): State {
  const holder = scope as { [stateKey]?: State };
  return (holder[stateKey] ??= { workers: new Set(), watched: new WeakSet() });
}

// Replaces the page's Worker with one that notes each worker that says it is SQLite's. Does
// nothing where there are no workers (the phones, Jest), and nothing the second time.
export function watchForSqliteWorker(scope: Scope = globalThis as Scope): void {
  const Original = scope.Worker;
  if (typeof Original !== 'function') return;
  const state = stateOf(scope);
  if (state.watched.has(Original)) return;

  const Watched = class extends (Original as new (...args: unknown[]) => WorkerLike) {
    constructor(...args: unknown[]) {
      super(...args);
      const onMessage = (event: Message) => {
        if (event.data?.type !== 'workerReady') return;
        state.workers.add(this);
        this.removeEventListener('message', onMessage);
      };
      this.addEventListener('message', onMessage);
    }
  } as unknown as WorkerClass;
  state.watched.add(Watched);
  scope.Worker = Watched;
}

// Tells SQLite's worker to close every database file, and waits for it to say it has. True when
// every worker that was seen answered. Every database must be closed first: an open one is of
// no use after this. Never rejects.
export async function shutDownSqliteWorkers(
  scope: Scope = globalThis as Scope,
  timeoutMs = 5000,
): Promise<boolean> {
  const { workers } = stateOf(scope);
  if (workers.size === 0) return false;
  const answers = [...workers].map(
    (worker) =>
      new Promise<boolean>((resolve) => {
        const done = (answered: boolean) => {
          clearTimeout(timer);
          worker.removeEventListener('message', onMessage);
          resolve(answered);
        };
        const onMessage = (event: Message) => {
          if (event.data?.type === 'workerShutdown') done(true);
        };
        const timer = setTimeout(() => done(false), timeoutMs);
        worker.addEventListener('message', onMessage);
        try {
          worker.postMessage({ type: 'shutdown' });
        } catch {
          done(false);
        }
      }),
  );
  return (await Promise.all(answers)).every(Boolean);
}

// In a browser only. (Asked by platform: something else may give the phones a `Worker` one day.)
if (isWeb) watchForSqliteWorker();
