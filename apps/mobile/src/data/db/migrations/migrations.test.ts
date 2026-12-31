import { migrate, schemaVersion } from '../migrate';
import { createTestDatabase } from '../testing/test-database';
import type { Database } from '../types';
import { meta } from './0001-meta';
import { migrations } from './index';

async function migrated(): Promise<Database> {
  const db = createTestDatabase();
  await migrate(db, migrations);
  return db;
}

function insertAction(db: Database, id: string, status = 'waiting') {
  return db.run(
    'INSERT INTO outbox (id, type, action, depends_on, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [id, 'setName', '{}', '[]', status, '2026-12-31T12:00:00.000Z'],
  );
}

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
    await expect(
      db.run('INSERT INTO meta (key, value) VALUES (?, ?)', ['n', null]),
    ).rejects.toThrow();
  });

  it("the migrations run on slice 1's database", async () => {
    const db = createTestDatabase();
    await migrate(db, [meta]);
    await db.run('INSERT INTO meta (key, value) VALUES (?, ?)', ['k', 'v']);
    await migrate(db, migrations);
    expect(await schemaVersion(db)).toBe(2);
    expect(await db.get('SELECT value FROM meta WHERE key = ?', ['k'])).toEqual({ value: 'v' });
    const tables = await db.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    );
    expect(tables.map((table) => table.name)).toEqual(
      expect.arrayContaining([
        'identity',
        'outbox',
        'me',
        'crawls',
        'crawl_members',
        'feed_positions',
      ]),
    );
  });

  it('identity and me hold one row', async () => {
    const db = await migrated();
    const identity =
      'INSERT INTO identity (id, device_id, person_id, public_key, created_at) VALUES (?, ?, ?, ?, ?)';
    const values = ['device', 'person', 'key', '2026-12-31T12:00:00.000Z'];
    await db.run(identity, [1, ...values]);
    await expect(db.run(identity, [2, ...values])).rejects.toThrow(/CHECK/);
    await db.run('INSERT INTO me (id) VALUES (?)', [1]);
    await expect(db.run('INSERT INTO me (id) VALUES (?)', [2])).rejects.toThrow(/CHECK/);
  });

  it('the outbox numbers its rows and never reuses a number', async () => {
    const db = await migrated();
    await insertAction(db, 'a');
    await insertAction(db, 'b');
    await db.run('DELETE FROM outbox WHERE id = ?', ['b']);
    await insertAction(db, 'c');
    expect(await db.all('SELECT seq, id FROM outbox ORDER BY seq')).toEqual([
      { seq: 1, id: 'a' },
      { seq: 3, id: 'c' },
    ]);
  });

  it('the outbox refuses a status it does not know', async () => {
    const db = await migrated();
    await expect(insertAction(db, 'a', 'sent')).rejects.toThrow(/CHECK/);
  });

  it('the outbox refuses the same action ID twice', async () => {
    const db = await migrated();
    await insertAction(db, 'a');
    await expect(insertAction(db, 'a')).rejects.toThrow(/UNIQUE/);
  });

  it('a crawl has one member row per person', async () => {
    const db = await migrated();
    const member =
      'INSERT INTO crawl_members (crawl_id, person_id, is_admin, joined_at) VALUES (?, ?, ?, ?)';
    await db.run(member, ['crawl', 'person', 1, '2026-12-31T12:00:00.000Z']);
    await db.run(member, ['crawl', 'other', 0, '2026-12-31T12:00:00.000Z']);
    await expect(
      db.run(member, ['crawl', 'person', 0, '2026-12-31T12:00:00.000Z']),
    ).rejects.toThrow(/UNIQUE/);
  });
});
