import type { DataSource, QueryRunner } from 'typeorm';

/** A transaction the test owns, to hold a row's lock while the API runs against it. */
export type HeldTransaction = {
  query<T = unknown>(sql: string, params?: unknown[]): Promise<T>;
  lockPerson(personId: string): Promise<void>;
  lockCrawl(crawlId: string): Promise<void>;
  /** Commits and lets the locks go. Safe to call twice. */
  release(): Promise<void>;
};

export async function holdTransaction(ds: DataSource): Promise<HeldTransaction> {
  const runner: QueryRunner = ds.createQueryRunner();
  await runner.connect();
  await runner.startTransaction();
  let released = false;
  const query = <T>(sql: string, params: unknown[] = []) => runner.query(sql, params) as Promise<T>;
  return {
    query,
    lockPerson: async (personId) => {
      await query('SELECT id FROM persons WHERE id = $1 FOR UPDATE', [personId]);
    },
    lockCrawl: async (crawlId) => {
      await query('SELECT id FROM crawls WHERE id = $1 FOR UPDATE', [crawlId]);
    },
    release: async () => {
      if (released) return;
      released = true;
      try {
        if (runner.isTransactionActive) await runner.commitTransaction();
      } finally {
        await runner.release();
      }
    },
  };
}

/** The statements of this database's sessions that wait for a lock right now. */
async function waitingStatements(ds: DataSource): Promise<string[]> {
  const rows: { query: string }[] = await ds.query(
    `SELECT query FROM pg_stat_activity
     WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`,
  );
  return rows.map((row) => row.query);
}

/**
 * Waits until `count` sessions wait for a lock with a statement that matches `statement`, so a
 * test knows a request has reached the lock it is meant to stop at. Throws after `timeoutMs`.
 */
export async function waitForWaiting(
  ds: DataSource,
  statement: RegExp,
  count = 1,
  timeoutMs = 3000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let seen: string[] = [];
  while (Date.now() < deadline) {
    seen = await waitingStatements(ds);
    if (seen.filter((one) => statement.test(one)).length >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(
    `Expected ${count} session(s) to wait for a lock with ${String(statement)}; waiting: ${JSON.stringify(seen)}`,
  );
}

/** Whether the promise settles within `ms`. It does not stop the promise. */
export async function settlesWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([promise.then(() => true as const), late]);
  } finally {
    clearTimeout(timer);
  }
}
