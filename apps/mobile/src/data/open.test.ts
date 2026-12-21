import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createNodeEngine } from './db/testing/node-engine';
import { nowIso, resetClock } from './clock';
import { newId, resetIdSource } from './ids';
import { openAppDatabase, prepareDatabase } from './open';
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
    expect(await db.get('PRAGMA user_version')).toEqual({ user_version: 1 });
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

describe('the build switch condition', () => {
  const condition = "__DEV__ || process.env.EXPO_PUBLIC_FIXTURES === '1'";
  const read = (file: string) => readFileSync(join(__dirname, file), 'utf8');

  it('is the same text in open.ts and fixtures/enabled.ts', () => {
    expect(read('open.ts')).toContain(`if (${condition}) {`);
    expect(read('fixtures/enabled.ts')).toContain(condition);
  });
});
