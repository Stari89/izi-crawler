import { createNodeEngine } from './db/testing/node-engine';
import { newId } from './ids';
import { nowIso, resetClock } from './clock';
import { resetIdSource } from './ids';
import { prepareDatabase } from './open';
import type { Fixture } from './fixtures/types';

afterEach(() => {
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
