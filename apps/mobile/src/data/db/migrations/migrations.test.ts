import { migrate, schemaVersion } from '../migrate';
import { createTestDatabase } from '../testing/test-database';
import { migrations } from './index';

describe('the real migrations', () => {
  it('the real migrations run on an empty database', async () => {
    const db = createTestDatabase();
    await migrate(db, migrations);
    expect(await schemaVersion(db)).toBe(migrations.length);
  });

  it('meta accepts a key and refuses a null value', async () => {
    const db = createTestDatabase();
    await migrate(db, migrations);
    await db.run('INSERT INTO meta (key, value) VALUES (?, ?)', ['k', 'v']);
    expect(await db.get('SELECT value FROM meta WHERE key = ?', ['k'])).toEqual({ value: 'v' });
    await expect(db.run('INSERT INTO meta (key, value) VALUES (?, ?)', ['n', null])).rejects.toThrow();
  });
});
