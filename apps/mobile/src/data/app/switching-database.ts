import type { Database } from '../db/types';

export type SwitchingDatabase = {
  // The same object for the whole run. Its close() rejects: the app closes databases, not a screen.
  readonly database: Database;
  // Calls go to `target` from now on, the ones that waited first, and every listener is told
  // that every table changed. With `isWanted`, nothing changes when it answers false at the
  // moment the target would be set (another database was asked for meanwhile); the answer
  // says whether the target was attached.
  attach(target: Database, isWanted?: () => boolean): Promise<boolean>;
  // Reads made from now on wait for the next attach. Writes are refused: one that waited would
  // land in whichever database comes next, which may not be the one its screen was showing.
  detach(): void;
};

type Listener = (tables: ReadonlySet<string>) => void;

// One Database for the screens while the database beneath it changes (a fixture chosen by a
// route, and back). The navigator and its screens stay mounted through a switch: a query made
// meanwhile waits and is answered by the next database, and a live query runs again on it. A
// write made meanwhile is refused (DatabaseChangingError).
// The sync never gets this object: it is bound to the one file it was started on.
export class DatabaseChangingError extends Error {
  constructor() {
    super("The app's data is not open right now. Try again.");
    this.name = 'DatabaseChangingError';
  }
}

export function createSwitchingDatabase(): SwitchingDatabase {
  const listeners = new Set<Listener>();
  let target: Database | null = null;
  let offTarget: (() => void) | null = null;
  let waiting: { promise: Promise<Database>; resolve: (database: Database) => void } | null = null;

  function current(): Database | Promise<Database> {
    if (target) return target;
    if (!waiting) {
      let resolve!: (database: Database) => void;
      const promise = new Promise<Database>((r) => (resolve = r));
      waiting = { promise, resolve };
    }
    return waiting.promise;
  }

  function forWriting(): Database {
    if (!target) throw new DatabaseChangingError();
    return target;
  }

  function notify(tables: ReadonlySet<string>): void {
    for (const listener of [...listeners]) {
      try {
        listener(tables);
      } catch {
        // One listener's fault must not keep the others from hearing of the change.
      }
    }
  }

  return {
    database: {
      run: async (sql, params) => forWriting().run(sql, params),
      all: async (sql, params) => (await current()).all(sql, params),
      get: async (sql, params) => (await current()).get(sql, params),
      transaction: async (work) => forWriting().transaction(work),
      onChange(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      close: () => Promise.reject(new Error("The app's database is closed by the app only")),
    },
    async attach(next, isWanted) {
      const tables = await next.all<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table'",
      );
      if (isWanted && !isWanted()) return false;
      offTarget?.();
      target = next;
      offTarget = next.onChange(notify);
      waiting?.resolve(next);
      waiting = null;
      notify(new Set(tables.map(({ name }) => name.toLowerCase())));
      return true;
    },
    detach() {
      offTarget?.();
      offTarget = null;
      target = null;
    },
  };
}
