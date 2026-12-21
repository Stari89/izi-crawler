import { createTestDatabase } from './testing/test-database';
import type { Database, Queries } from './types';

async function setup(): Promise<Database> {
  const db = createTestDatabase();
  await db.run('CREATE TABLE t (id INTEGER PRIMARY KEY, body TEXT) STRICT');
  await db.run('CREATE TABLE u (id INTEGER PRIMARY KEY, body TEXT) STRICT');
  return db;
}

// Keeps the tx of a finished transaction and uses it for each of the three calls.
async function tx_after(db: Database): Promise<void> {
  let kept!: Queries;
  await db.transaction(async (tx) => {
    kept = tx;
  });
  const results = await Promise.allSettled([
    kept.run('INSERT INTO t (id, body) VALUES (9, ?)', ['z']),
    kept.all('SELECT * FROM t'),
    kept.get('SELECT * FROM t'),
  ]);
  const failed = results.filter((r) => r.status === 'rejected');
  if (failed.length !== 3) throw new Error('a call on an ended tx did not reject');
  throw (failed[0] as PromiseRejectedResult).reason;
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('Database', () => {
  it('run then all returns the row', async () => {
    const db = await setup();
    await db.run('INSERT INTO t (id, body) VALUES (?, ?)', [1, 'a']);
    expect(await db.all('SELECT * FROM t')).toEqual([{ id: 1, body: 'a' }]);
  });

  it('get returns null when there is no row', async () => {
    const db = await setup();
    expect(await db.get('SELECT * FROM t WHERE id = ?', [9])).toBeNull();
  });

  it('a write outside a transaction notifies its table once', async () => {
    const db = await setup();
    const listener = jest.fn();
    db.onChange(listener);
    await db.run('INSERT INTO t (id, body) VALUES (1, ?)', ['a']);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(new Set(['t']));
  });

  it('a transaction notifies once, after commit, with every table written', async () => {
    const db = await setup();
    const listener = jest.fn();
    db.onChange(listener);
    await db.transaction(async (tx) => {
      await tx.run('INSERT INTO t (id, body) VALUES (1, ?)', ['a']);
      await tx.run('INSERT INTO t (id, body) VALUES (2, ?)', ['b']);
      await tx.run('INSERT INTO u (id, body) VALUES (1, ?)', ['c']);
      expect(listener).not.toHaveBeenCalled();
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(new Set(['t', 'u']));
  });

  it('names a table in lower case whatever case the SQL wrote', async () => {
    const db = await setup();
    const listener = jest.fn();
    db.onChange(listener);
    await db.run('INSERT INTO T (id, body) VALUES (1, ?)', ['a']);
    expect(listener).toHaveBeenCalledWith(new Set(['t']));
  });

  it('a read notifies nothing', async () => {
    const db = await setup();
    const listener = jest.fn();
    db.onChange(listener);
    await db.all('SELECT * FROM t');
    await db.get('SELECT * FROM t');
    await db.transaction(async (tx) => {
      await tx.all('SELECT * FROM t');
    });
    expect(listener).not.toHaveBeenCalled();
  });

  it('a transaction that throws rolls back, rethrows and notifies nothing', async () => {
    const db = await setup();
    const listener = jest.fn();
    db.onChange(listener);
    await expect(
      db.transaction(async (tx) => {
        await tx.run('INSERT INTO t (id, body) VALUES (1, ?)', ['a']);
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await db.get('SELECT * FROM t WHERE id = 1')).toBeNull();
    expect(listener).not.toHaveBeenCalled();
    await db.transaction(async (tx) => {
      await tx.run('INSERT INTO t (id, body) VALUES (2, ?)', ['b']);
    });
    expect(await db.all('SELECT id FROM t')).toEqual([{ id: 2 }]);
  });

  it('two transactions started together do not interleave', async () => {
    const db = await setup();
    const work = (id: number) =>
      db.transaction(async (tx) => {
        await tx.run('INSERT INTO t (id, body) VALUES (?, ?)', [id, 'x']);
        await tick();
        const row = await tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM t');
        return row?.n;
      });
    const [first, second] = await Promise.all([work(1), work(2)]);
    expect(first).toBe(1);
    expect(second).toBe(2);
    expect((await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM t'))?.n).toBe(2);
  });

  it('a write outside a transaction waits for a running transaction', async () => {
    const db = await setup();
    const order: string[] = [];
    const running = db.transaction(async (tx) => {
      await tx.run('INSERT INTO t (id, body) VALUES (1, ?)', ['a']);
      await tick();
      order.push('transaction done');
    });
    const outside = db
      .run('INSERT INTO t (id, body) VALUES (2, ?)', ['b'])
      .then(() => order.push('outside done'));
    await Promise.all([running, outside]);
    expect(order).toEqual(['transaction done', 'outside done']);
  });

  it('a tx used after the transaction ended rejects and writes nothing', async () => {
    const db = await setup();
    const listener = jest.fn();
    db.onChange(listener);
    let late: Promise<void> | undefined;
    await db.transaction(async (tx) => {
      await tx.run('INSERT INTO t (id, body) VALUES (1, ?)', ['a']);
      late = (async () => {
        await tick();
        await tx.run('INSERT INTO t (id, body) VALUES (2, ?)', ['b']);
      })();
      late.catch(() => undefined);
    });
    await expect(late).rejects.toThrow(/transaction has ended/);
    await expect(tx_after(db)).rejects.toThrow(/transaction has ended/);
    expect(await db.all('SELECT id FROM t')).toEqual([{ id: 1 }]);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('onChange returns an unsubscribe that stops the calls', async () => {
    const db = await setup();
    const listener = jest.fn();
    const unsubscribe = db.onChange(listener);
    await db.run('INSERT INTO t (id, body) VALUES (1, ?)', ['a']);
    unsubscribe();
    await db.run('INSERT INTO t (id, body) VALUES (2, ?)', ['b']);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('a listener that throws does not break the write or the other listeners', async () => {
    const db = await setup();
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const other = jest.fn();
    db.onChange(() => {
      throw new Error('bad listener');
    });
    db.onChange(other);
    await db.run('INSERT INTO t (id, body) VALUES (1, ?)', ['a']);
    expect(other).toHaveBeenCalledTimes(1);
    expect(await db.all('SELECT id FROM t')).toEqual([{ id: 1 }]);
    error.mockRestore();
  });
});
