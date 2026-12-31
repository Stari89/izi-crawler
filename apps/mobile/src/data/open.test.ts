import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { nowIso, resetClock, setClock } from './clock';
import { migrations } from './db/migrations';
import { createNodeEngine } from './db/testing/node-engine';
import { newId, resetIdSource, setIdSource } from './ids';
import {
  DatabaseAlreadyOpenError,
  openAppDatabase,
  prepareDatabase,
  resolveFixtureName,
} from './open';
import type { Fixture } from './fixtures/types';

const mockOpen = jest.fn();
const mockDelete = jest.fn();
jest.mock('./db/expo-engine', () => ({
  openExpoEngine: (...args: unknown[]) => mockOpen(...args),
  deleteExpoDatabase: (...args: unknown[]) => mockDelete(...args),
}));

beforeEach(() => {
  mockOpen.mockImplementation(async () => createNodeEngine());
  mockDelete.mockResolvedValue(undefined);
});

afterEach(() => {
  mockOpen.mockReset();
  mockDelete.mockReset();
  resetClock();
  resetIdSource();
});

const sample: Fixture = {
  name: 'sample',
  clock: '2026-12-18T21:40:00.000Z',
  async load(db) {
    await db.run("INSERT INTO meta (key, value) VALUES ('sample', 'yes')");
  },
};

describe('prepareDatabase', () => {
  it('migrates a new database', async () => {
    const db = await prepareDatabase(createNodeEngine(), null);
    expect(await db.get('PRAGMA user_version')).toEqual({ user_version: migrations.length });
    await db.close();
  });

  it("loads the fixture's rows and pins the clock and the IDs", async () => {
    const db = await prepareDatabase(createNodeEngine(), sample);
    expect(await db.get("SELECT value FROM meta WHERE key = 'sample'")).toEqual({ value: 'yes' });
    expect(nowIso()).toBe('2026-12-18T21:40:00.000Z');
    const first = newId();
    const second = newId();
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(second).not.toBe(first);
    await db.close();
    resetIdSource();
    const again = await prepareDatabase(createNodeEngine(), sample);
    expect(newId()).toBe(first);
    await again.close();
  });

  it('with no fixture it pins nothing', async () => {
    const before = Date.now();
    const db = await prepareDatabase(createNodeEngine(), null);
    expect(Date.parse(nowIso())).toBeGreaterThanOrEqual(before);
    expect(newId()).not.toBe(newId());
    await db.close();
  });
});

describe('openAppDatabase', () => {
  it.each([null, undefined, 'no-such-fixture', 'toString'])(
    'opens izi.db for %s and returns no fixture',
    async (name) => {
      const { database, fixture } = await openAppDatabase(name);
      expect(fixture).toBeNull();
      expect(mockOpen.mock.calls).toEqual([['izi.db']]);
      expect(mockDelete).not.toHaveBeenCalled();
      await database.close();
    },
  );

  it('rebuilds fixture-<name>.db for a known name and never touches izi.db', async () => {
    const { database, fixture } = await openAppDatabase('counter');
    expect(fixture).toBe('counter');
    expect(mockDelete.mock.calls).toEqual([['fixture-counter.db']]);
    expect(mockOpen.mock.calls).toEqual([['fixture-counter.db']]);
    expect(await database.get("SELECT value FROM meta WHERE key = 'dev.counter'")).toEqual({
      value: '41',
    });
    await database.close();
  });

  it('lets a rejection from opening reach the caller', async () => {
    mockOpen.mockRejectedValueOnce(new Error('already open in another tab'));
    await expect(openAppDatabase()).rejects.toThrow('already open in another tab');
  });

  it('lets a rejection from the delete reach the caller and opens nothing', async () => {
    mockDelete.mockRejectedValueOnce(new Error('currently open'));
    await expect(openAppDatabase('counter')).rejects.toThrow('currently open');
    expect(mockOpen).not.toHaveBeenCalled();
  });
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}
const tick = () => new Promise((r) => setTimeout(r, 10));

describe('openAppDatabase, one file at a time', () => {
  it('waits for a pending close of the same file before it opens', async () => {
    const { database } = await openAppDatabase();
    const gate = deferred();
    const engine = createNodeEngine();
    const realClose = engine.close.bind(engine);
    engine.close = async () => {
      await gate.promise;
      await realClose();
    };
    // A second open whose database closes slowly stands in for the pending close.
    mockOpen.mockImplementationOnce(async () => engine);
    await database.close();
    const slow = await openAppDatabase();
    const closing = slow.database.close();
    mockOpen.mockClear();
    const next = openAppDatabase();
    await tick();
    expect(mockOpen).not.toHaveBeenCalled();
    gate.resolve();
    await closing;
    const reopened = await next;
    expect(mockOpen).toHaveBeenCalledTimes(1);
    await reopened.database.close();
  });

  it('does not let a rejected open block the next one', async () => {
    mockOpen.mockRejectedValueOnce(new Error('already open in another tab'));
    await expect(openAppDatabase()).rejects.toThrow('already open');
    const { database } = await openAppDatabase();
    expect(await database.get('PRAGMA user_version')).toEqual({ user_version: migrations.length });
    await database.close();
  });

  it('closes inside the chain when the signal aborts during the open', async () => {
    const gate = deferred();
    const engine = createNodeEngine();
    const closed = jest.fn();
    const realClose = engine.close.bind(engine);
    engine.close = async () => {
      closed();
      await realClose();
    };
    mockOpen.mockImplementationOnce(async () => {
      await gate.promise;
      return engine;
    });
    const controller = new AbortController();
    const first = openAppDatabase(null, { signal: controller.signal });
    const second = openAppDatabase();
    await tick();
    expect(mockOpen).toHaveBeenCalledTimes(1);
    controller.abort();
    gate.resolve();
    await expect(first).rejects.toThrow();
    expect(closed).toHaveBeenCalledTimes(1);
    await (await second).database.close();
  });

  it('closes only once', async () => {
    const engine = createNodeEngine();
    const close = jest.spyOn(engine, 'close');
    mockOpen.mockImplementationOnce(async () => engine);
    const { database } = await openAppDatabase();
    await Promise.all([database.close(), database.close()]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('resets the clock and the IDs a fixture pinned when the real database opens', async () => {
    const fixtureOpen = await openAppDatabase('counter');
    expect(nowIso()).toBe('2026-12-18T21:40:00.000Z');
    await fixtureOpen.database.close();
    const before = Date.now();
    const { database } = await openAppDatabase();
    expect(Date.parse(nowIso())).toBeGreaterThanOrEqual(before);
    expect(newId()).not.toMatch(/^00000000-0000-7000-8000-/);
    await database.close();
  });

  it('an aborted fixture open leaves the clock and the IDs unpinned', async () => {
    const gate = deferred();
    mockOpen.mockImplementationOnce(async () => {
      await gate.promise;
      return createNodeEngine();
    });
    const controller = new AbortController();
    const opening = openAppDatabase('counter', { signal: controller.signal });
    await tick();
    controller.abort();
    gate.resolve();
    await expect(opening).rejects.toThrow();
    const before = Date.now();
    expect(Date.parse(nowIso())).toBeGreaterThanOrEqual(before);
    expect(newId()).not.toMatch(/^00000000-0000-7000-8000-/);
  });

  it('closing a fixture database unpins the clock and the IDs', async () => {
    const { database } = await openAppDatabase('counter');
    expect(nowIso()).toBe('2026-12-18T21:40:00.000Z');
    expect(newId()).toMatch(/^00000000-0000-7000-8000-/);
    await database.close();
    const before = Date.now();
    expect(Date.parse(nowIso())).toBeGreaterThanOrEqual(before);
    expect(newId()).not.toMatch(/^00000000-0000-7000-8000-/);
  });

  it('a fixture open that is given up after izi.db opened does not pin its session', async () => {
    const gate = deferred();
    mockOpen.mockImplementationOnce(async () => {
      await gate.promise;
      return createNodeEngine();
    });
    const controller = new AbortController();
    const fixtureOpening = openAppDatabase('counter', { signal: controller.signal });
    await tick();
    const real = await openAppDatabase();
    controller.abort();
    gate.resolve();
    await expect(fixtureOpening).rejects.toThrow();
    const before = Date.now();
    expect(Date.parse(nowIso())).toBeGreaterThanOrEqual(before);
    expect(newId()).not.toMatch(/^00000000-0000-7000-8000-/);
    await real.database.close();
  });

  it('closing a fixture database does not unpin what another fixture pinned since', async () => {
    const first = await openAppDatabase('counter');
    const second = await openAppDatabase('empty');
    await first.database.close();
    expect(nowIso()).toBe('2026-12-18T21:40:00.000Z');
    expect(newId()).toMatch(/^00000000-0000-7000-8000-/);
    await second.database.close();
  });

  it('keeps a clock set by a test when no fixture and no open is involved', () => {
    setClock(() => new Date(0));
    setIdSource(() => 'x');
    expect(nowIso()).toBe('1970-01-01T00:00:00.000Z');
  });
});

describe('openAppDatabase, one connection per file', () => {
  it('refuses a second open of a file that is open', async () => {
    const first = await openAppDatabase();
    await expect(openAppDatabase()).rejects.toBeInstanceOf(DatabaseAlreadyOpenError);
    expect(mockOpen).toHaveBeenCalledTimes(1);
    await first.database.close();
  });

  it('opens the file again once its close has ended', async () => {
    const first = await openAppDatabase();
    void first.database.close();
    const second = await openAppDatabase();
    expect(await second.database.get('PRAGMA user_version')).toEqual({
      user_version: migrations.length,
    });
    await second.database.close();
  });

  it('opens a fixture while the real database is open, and refuses the same fixture twice', async () => {
    const real = await openAppDatabase();
    const fixture = await openAppDatabase('counter');
    await expect(openAppDatabase('counter')).rejects.toBeInstanceOf(DatabaseAlreadyOpenError);
    await fixture.database.close();
    await real.database.close();
  });

  it('frees the file when its close fails', async () => {
    const engine = createNodeEngine();
    mockOpen.mockResolvedValueOnce({
      ...engine,
      close: async () => {
        await engine.close();
        throw new Error('close failed');
      },
    });
    const first = await openAppDatabase();
    await expect(first.database.close()).rejects.toThrow('close failed');
    const second = await openAppDatabase();
    await second.database.close();
  });

  it('an open that was given up leaves the file free', async () => {
    const controller = new AbortController();
    const opening = openAppDatabase(null, { signal: controller.signal });
    controller.abort(new Error('given up'));
    await expect(opening).rejects.toThrow('given up');
    const next = await openAppDatabase();
    await next.database.close();
  });
});

describe('resolveFixtureName', () => {
  it('gives the name of a fixture that exists, and null otherwise', () => {
    expect(resolveFixtureName('counter')).toBe('counter');
    expect(resolveFixtureName('no-such-fixture')).toBeNull();
    expect(resolveFixtureName('toString')).toBeNull();
    expect(resolveFixtureName(null)).toBeNull();
    expect(resolveFixtureName(undefined)).toBeNull();
    expect(resolveFixtureName('')).toBeNull();
  });
});

describe('the build switch condition', () => {
  const condition = "__DEV__ || process.env.EXPO_PUBLIC_FIXTURES === '1'";
  const read = (file: string) => readFileSync(join(__dirname, file), 'utf8');

  it('is the same text in open.ts and fixtures/enabled.ts', () => {
    expect(read('open.ts')).toContain(`if (${condition}) {`);
    expect(read('fixtures/enabled.ts')).toContain(condition);
  });
});
