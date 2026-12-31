import { shutDownSqliteWorkers, watchForSqliteWorker } from './sqlite-web-worker';

type Listener = (event: { data?: { type?: unknown } | null }) => void;

// A worker as the page sees it. `answersShutdown` is what SQLite's worker does.
class FakeWorker {
  static made: FakeWorker[] = [];
  listeners = new Set<Listener>();
  posted: unknown[] = [];
  answersShutdown = true;

  constructor(public url: string) {
    FakeWorker.made.push(this);
  }
  addEventListener(_type: 'message', listener: Listener) {
    this.listeners.add(listener);
  }
  removeEventListener(_type: 'message', listener: Listener) {
    this.listeners.delete(listener);
  }
  postMessage(message: unknown) {
    this.posted.push(message);
    if ((message as { type?: string }).type === 'shutdown' && this.answersShutdown) {
      setTimeout(() => this.says({ type: 'workerShutdown' }), 1);
    }
  }
  says(data: { type?: unknown } | null) {
    for (const listener of [...this.listeners]) listener({ data });
  }
}

type Scope = Parameters<typeof watchForSqliteWorker>[0] & { Worker: typeof FakeWorker };

function page(): Scope {
  FakeWorker.made = [];
  const scope = { Worker: FakeWorker } as Scope;
  watchForSqliteWorker(scope);
  return scope;
}

test("SQLite's worker is told to shut down, and the answer is waited for", async () => {
  const scope = page();
  const worker = new scope.Worker('blob:sqlite');
  expect(worker).toBeInstanceOf(FakeWorker);
  expect(worker.url).toBe('blob:sqlite');
  worker.says({ type: 'workerReady' });

  expect(await shutDownSqliteWorkers(scope)).toBe(true);
  expect(worker.posted).toEqual([{ type: 'shutdown' }]);
  // It starts again by itself, and is shut down again the next time.
  expect(await shutDownSqliteWorkers(scope)).toBe(true);
  expect(worker.posted).toHaveLength(2);
  expect(worker.listeners.size).toBe(0);
});

test('a worker that never said it is SQLite is left alone', async () => {
  const scope = page();
  const other = new scope.Worker('blob:other');
  other.says({ type: 'something else' });
  other.says(null);
  expect(await shutDownSqliteWorkers(scope)).toBe(false);
  expect(other.posted).toEqual([]);
});

test('a worker that does not answer in time counts as not shut down', async () => {
  const scope = page();
  const worker = new scope.Worker('blob:sqlite');
  worker.says({ type: 'workerReady' });
  worker.answersShutdown = false;
  expect(await shutDownSqliteWorkers(scope, 20)).toBe(false);
  expect(worker.listeners.size).toBe(0);
});

test('a worker that cannot be told counts as not shut down', async () => {
  const scope = page();
  const worker = new scope.Worker('blob:sqlite');
  worker.says({ type: 'workerReady' });
  worker.postMessage = () => {
    throw new Error('the worker is gone');
  };
  expect(await shutDownSqliteWorkers(scope, 20)).toBe(false);
});

test('watching twice wraps once, and keeps the workers seen so far', async () => {
  const scope = page();
  const Watched = scope.Worker;
  const worker = new scope.Worker('blob:sqlite');
  worker.says({ type: 'workerReady' });
  // The module is evaluated again by Fast Refresh.
  watchForSqliteWorker(scope);
  expect(scope.Worker).toBe(Watched);
  expect(await shutDownSqliteWorkers(scope)).toBe(true);
});

test('where there are no workers (the phones) nothing happens', async () => {
  const scope = {};
  watchForSqliteWorker(scope);
  expect(scope).toEqual({});
  expect(await shutDownSqliteWorkers(scope)).toBe(false);
});
