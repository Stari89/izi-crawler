import type { Database, Engine, Queries, Row, SqlValue } from './types';
import { writtenTable } from './written-table';

type Listener = (tables: ReadonlySet<string>) => void;

export function createDatabase(engine: Engine): Database {
  const listeners = new Set<Listener>();
  // One promise chain: every top-level call waits for the one before it.
  let queue: Promise<unknown> = Promise.resolve();

  function enqueue<T>(job: () => Promise<T>): Promise<T> {
    const result = queue.then(job);
    queue = result.catch(() => undefined);
    return result;
  }

  function notify(tables: ReadonlySet<string>): void {
    if (tables.size === 0) return;
    for (const listener of [...listeners]) {
      try {
        listener(tables);
      } catch (error) {
        console.error('A database change listener threw', error);
      }
    }
  }

  function queries(written: Set<string>): Queries {
    const all = async <T extends Row>(sql: string, params: readonly SqlValue[] = []) =>
      (await engine.all(sql, params)) as T[];
    return {
      async run(sql, params = []) {
        await engine.run(sql, params);
        const table = writtenTable(sql);
        if (table) written.add(table);
      },
      all,
      async get<T extends Row>(sql: string, params: readonly SqlValue[] = []) {
        return (await all<T>(sql, params))[0] ?? null;
      },
    };
  }

  // The tx handed to `work`: every call on it rejects once `work` has settled.
  function endable(inner: Queries): { tx: Queries; end: () => void } {
    let ended = false;
    const guard =
      <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
      (...args: A): Promise<R> =>
        ended
          ? Promise.reject(new Error('The transaction has ended: this tx can no longer be used'))
          : call(...args);
    return {
      tx: {
        run: guard(inner.run),
        all: guard(inner.all) as Queries['all'],
        get: guard(inner.get) as Queries['get'],
      },
      end: () => {
        ended = true;
      },
    };
  }

  async function inQueue<T>(work: (q: Queries) => Promise<T>): Promise<T> {
    const written = new Set<string>();
    const result = await work(queries(written));
    notify(written);
    return result;
  }

  return {
    run: (sql, params) => enqueue(() => inQueue((q) => q.run(sql, params))),
    all: (sql, params) => enqueue(() => inQueue((q) => q.all(sql, params))),
    get: (sql, params) => enqueue(() => inQueue((q) => q.get(sql, params))),
    transaction: (work) =>
      enqueue(async () => {
        const written = new Set<string>();
        await engine.run('BEGIN IMMEDIATE', []);
        const { tx, end } = endable(queries(written));
        let result: Awaited<ReturnType<typeof work>>;
        try {
          try {
            result = await work(tx);
          } finally {
            end();
          }
          await engine.run('COMMIT', []);
        } catch (error) {
          try {
            await engine.run('ROLLBACK', []);
          } catch {
            // The original error is the one to report.
          }
          throw error;
        }
        notify(written);
        return result;
      }),
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    close: () => enqueue(() => engine.close()),
  };
}
