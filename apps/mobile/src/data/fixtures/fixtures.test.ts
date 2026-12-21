import { createTestDatabase } from '../db/testing/test-database';
import { migrate } from '../db/migrate';
import { migrations } from '../db/migrations';
import { fixtureLibrary } from './index';

const { fixtures } = fixtureLibrary;

describe('fixtures', () => {
  it('every fixture loads on a migrated database', async () => {
    const names = Object.keys(fixtures);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      const fixture = fixtures[name]!;
      expect(fixture.name).toBe(name);
      expect(Number.isNaN(Date.parse(fixture.clock))).toBe(false);
      const db = createTestDatabase();
      await migrate(db, migrations);
      await expect(db.transaction((tx) => fixture.load(tx))).resolves.toBeUndefined();
      await db.close();
    }
  });

  it('carries the marker the image check looks for', () => {
    expect(fixtureLibrary.marker).toBe('izi-fixture-marker');
  });

  it('counter sets the counter to 41', async () => {
    const db = createTestDatabase();
    await migrate(db, migrations);
    await db.transaction((tx) => fixtures.counter!.load(tx));
    expect(await db.get("SELECT value FROM meta WHERE key = 'dev.counter'")).toEqual({
      value: '41',
    });
    await db.close();
  });
});
