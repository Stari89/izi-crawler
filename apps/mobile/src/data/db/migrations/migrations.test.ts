import { migrate, schemaVersion } from '../migrate';
import { createTestDatabase } from '../testing/test-database';
import type { Database } from '../types';
import { meta } from './0001-meta';
import { sync } from './0002-sync';
import { crawlDetails } from './0003-crawl-details';
import { myJoinRequest } from './0004-my-join-request';
import { crawlJoinRequests } from './0005-crawl-join-requests';
import { leavingAndRemoval } from './0006-leaving-and-removal';
import { migrations } from './index';

async function migrated(): Promise<Database> {
  const db = createTestDatabase();
  await migrate(db, migrations);
  return db;
}

// The crawl columns the older migrations knew: what they must keep. `left_at` came with 6.
const CRAWL_COLUMNS = 'id, name, started_at, ended_at, pending_action_id';
// The same for the outbox: `crawl_id` came with 7.
const OUTBOX_COLUMNS =
  'seq, id, type, action, depends_on, status, refusal_code, refusal_reason, first_sent_at, created_at';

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
    expect(await schemaVersion(db)).toBe(migrations.length);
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

  describe('migration 3, on a database that synced before it', () => {
    const CRAWL = '00000000-0000-7000-8000-0000000c0001';
    const WAITING = '00000000-0000-7000-8000-0000000c0002';
    const TIME = '2026-12-31T12:00:00.000Z';

    async function syncedBefore(): Promise<Database> {
      const db = createTestDatabase();
      await migrate(db, [meta, sync]);
      await db.run("INSERT INTO me (id, name, server_name) VALUES (1, 'Ana', 'Ana')");
      await db.run('INSERT INTO crawls (id, name, started_at) VALUES (?, ?, ?)', [
        CRAWL,
        'Stag',
        TIME,
      ]);
      await db.run(
        "INSERT INTO crawl_members (crawl_id, person_id, name, is_admin, joined_at) VALUES (?, 'p', 'Ana', 1, ?)",
        [CRAWL, TIME],
      );
      // A start that waits: it has no position.
      await db.run('INSERT INTO crawls (id, started_at, pending_action_id) VALUES (?, ?, ?)', [
        WAITING,
        TIME,
        'a',
      ]);
      await insertAction(db, 'a');
      await db.run("INSERT INTO feed_positions (feed, position) VALUES ('person', 7)");
      await db.run('INSERT INTO feed_positions (feed, position) VALUES (?, 4)', [CRAWL]);
      return db;
    }

    it('sets every feed back to its start, so the kinds passed over are read again', async () => {
      const db = await syncedBefore();
      await migrate(db, migrations);
      expect(await db.all('SELECT feed, position FROM feed_positions ORDER BY feed')).toEqual([
        { feed: CRAWL, position: 0 },
        { feed: 'person', position: 0 },
      ]);
    });

    it('keeps the copy of the server data, the waiting rows and the outbox', async () => {
      const db = await syncedBefore();
      const read = async () => ({
        me: await db.all('SELECT * FROM me'),
        crawls: await db.all(`SELECT ${CRAWL_COLUMNS} FROM crawls ORDER BY id`),
        members: await db.all('SELECT * FROM crawl_members'),
        outbox: await db.all(`SELECT ${OUTBOX_COLUMNS} FROM outbox`),
      });
      const before = await read();
      await migrate(db, migrations);
      expect(await read()).toEqual(before);
      expect(before.crawls).toHaveLength(2);
      expect(before.outbox).toHaveLength(1);
    });

    it('makes crawl_details, empty, with one row per crawl', async () => {
      const db = await syncedBefore();
      await migrate(db, migrations);
      expect(await db.all('SELECT * FROM crawl_details')).toEqual([]);
      const insert =
        "INSERT INTO crawl_details (crawl_id, invite_code, lets_in, started_by_name) VALUES (?, NULL, 'admins', NULL)";
      await db.run(insert, [CRAWL]);
      await expect(db.run(insert, [CRAWL])).rejects.toThrow(/UNIQUE/);
    });
  });

  describe('migration 4, on a database that synced before it', () => {
    const CRAWL = '00000000-0000-7000-8000-0000000c0001';
    const TIME = '2026-12-31T12:00:00.000Z';

    async function syncedBefore(): Promise<Database> {
      const db = createTestDatabase();
      await migrate(db, [meta, sync, crawlDetails]);
      await db.run("INSERT INTO me (id, name, server_name) VALUES (1, 'Ana', 'Ana')");
      await db.run('INSERT INTO crawls (id, name, started_at) VALUES (?, ?, ?)', [
        CRAWL,
        'Stag',
        TIME,
      ]);
      await db.run(
        "INSERT INTO crawl_details (crawl_id, invite_code, lets_in, started_by_name) VALUES (?, 'K7P2QX', 'members', 'Ana')",
        [CRAWL],
      );
      await db.run("INSERT INTO feed_positions (feed, position) VALUES ('person', 9)");
      await db.run('INSERT INTO feed_positions (feed, position) VALUES (?, 5)', [CRAWL]);
      return db;
    }

    it('sets every feed back to its start and keeps what the device has', async () => {
      const db = await syncedBefore();
      const read = async () => ({
        me: await db.all('SELECT * FROM me'),
        crawls: await db.all(`SELECT ${CRAWL_COLUMNS} FROM crawls`),
        details: await db.all('SELECT * FROM crawl_details'),
      });
      const before = await read();
      await migrate(db, migrations);
      expect(await read()).toEqual(before);
      expect(before.details).toHaveLength(1);
      expect(await db.all('SELECT feed, position FROM feed_positions ORDER BY feed')).toEqual([
        { feed: CRAWL, position: 0 },
        { feed: 'person', position: 0 },
      ]);
    });

    it('makes my_join_request, empty, keyed by the request', async () => {
      const db = await syncedBefore();
      await migrate(db, migrations);
      expect(await db.all('SELECT * FROM my_join_request')).toEqual([]);
      const insert = `INSERT INTO my_join_request
        (id, crawl_id, code, crawl_started_at, member_count, answered_by, status, asked_at)
        VALUES ('r', ?, 'K7P2QX', ?, 1, 'admins', 'waiting', ?)`;
      await db.run(insert, [CRAWL, TIME, TIME]);
      await expect(db.run(insert, [CRAWL, TIME, TIME])).rejects.toThrow(/UNIQUE/);
    });
  });

  describe('migration 5, on a database that synced before it', () => {
    const CRAWL = '00000000-0000-7000-8000-0000000c0001';
    const TIME = '2026-12-31T12:00:00.000Z';

    async function syncedBefore(): Promise<Database> {
      const db = createTestDatabase();
      await migrate(db, [meta, sync, crawlDetails, myJoinRequest]);
      await db.run("INSERT INTO me (id, name, server_name) VALUES (1, 'Ana', 'Ana')");
      await db.run('INSERT INTO crawls (id, name, started_at) VALUES (?, ?, ?)', [
        CRAWL,
        'Stag',
        TIME,
      ]);
      await db.run(
        "INSERT INTO crawl_members (crawl_id, person_id, name, is_admin, joined_at) VALUES (?, 'p', 'Ana', 1, ?)",
        [CRAWL, TIME],
      );
      await db.run("INSERT INTO feed_positions (feed, position) VALUES ('person', 9)");
      await db.run('INSERT INTO feed_positions (feed, position) VALUES (?, 7)', [CRAWL]);
      return db;
    }

    it('sets every feed back to its start and keeps what the device has', async () => {
      const db = await syncedBefore();
      const read = async () => ({
        me: await db.all('SELECT * FROM me'),
        crawls: await db.all(`SELECT ${CRAWL_COLUMNS} FROM crawls`),
        members: await db.all('SELECT * FROM crawl_members'),
      });
      const before = await read();
      await migrate(db, migrations);
      expect(await read()).toEqual(before);
      expect(before.members).toHaveLength(1);
      expect(await db.all('SELECT feed, position FROM feed_positions ORDER BY feed')).toEqual([
        { feed: CRAWL, position: 0 },
        { feed: 'person', position: 0 },
      ]);
    });

    it('makes crawl_join_requests, empty, keyed by the request', async () => {
      const db = await syncedBefore();
      await migrate(db, migrations);
      expect(await db.all('SELECT * FROM crawl_join_requests')).toEqual([]);
      const insert = `INSERT INTO crawl_join_requests (id, crawl_id, name, asked_at, removed_earlier)
        VALUES ('r', ?, 'Dora', ?, 0)`;
      await db.run(insert, [CRAWL, TIME]);
      await expect(db.run(insert, [CRAWL, TIME])).rejects.toThrow(/UNIQUE/);
    });
  });

  describe('migration 6, on a database that synced before it', () => {
    const CRAWL = '00000000-0000-7000-8000-0000000c0001';
    const TIME = '2026-12-31T12:00:00.000Z';

    async function syncedBefore(): Promise<Database> {
      const db = createTestDatabase();
      await migrate(db, [meta, sync, crawlDetails, myJoinRequest, crawlJoinRequests]);
      await db.run("INSERT INTO me (id, name, server_name) VALUES (1, 'Ana', 'Ana')");
      await db.run('INSERT INTO crawls (id, name, started_at) VALUES (?, ?, ?)', [
        CRAWL,
        'Stag',
        TIME,
      ]);
      await db.run(
        "INSERT INTO crawl_members (crawl_id, person_id, name, is_admin, joined_at) VALUES (?, 'p', 'Ana', 1, ?)",
        [CRAWL, TIME],
      );
      await db.run("INSERT INTO feed_positions (feed, position) VALUES ('person', 9)");
      await db.run('INSERT INTO feed_positions (feed, position) VALUES (?, 7)', [CRAWL]);
      return db;
    }

    it('sets every feed back to its start, keeps what the device has, and no crawl is left', async () => {
      const db = await syncedBefore();
      const read = async () => ({
        me: await db.all('SELECT * FROM me'),
        crawls: await db.all(`SELECT ${CRAWL_COLUMNS} FROM crawls`),
        members: await db.all('SELECT * FROM crawl_members'),
      });
      const before = await read();
      await migrate(db, migrations);
      expect(await read()).toEqual(before);
      expect(before.members).toHaveLength(1);
      expect(await db.all('SELECT left_at FROM crawls')).toEqual([{ left_at: null }]);
      expect(await db.all('SELECT feed, position FROM feed_positions ORDER BY feed')).toEqual([
        { feed: CRAWL, position: 0 },
        { feed: 'person', position: 0 },
      ]);
    });

    it('makes removal_notices, empty, open by default, one row per removal', async () => {
      const db = await syncedBefore();
      await migrate(db, migrations);
      expect(await db.all('SELECT * FROM removal_notices')).toEqual([]);
      const insert = `INSERT INTO removal_notices (crawl_id, removed_at, crawl_name, crawl_started_at)
        VALUES (?, ?, NULL, ?)`;
      await db.run(insert, [CRAWL, TIME, TIME]);
      expect(await db.all('SELECT closed, crawl_name FROM removal_notices')).toEqual([
        { closed: 0, crawl_name: null },
      ]);
      await expect(db.run(insert, [CRAWL, TIME, TIME])).rejects.toThrow(/UNIQUE/);
      // Removed from the same crawl a second time: a second row.
      await db.run(insert, [CRAWL, '2026-12-31T13:00:00.000Z', TIME]);
      expect(await db.all('SELECT * FROM removal_notices')).toHaveLength(2);
    });
  });

  describe('migration 7, on a database that synced before it', () => {
    const CRAWL = '00000000-0000-7000-8000-0000000c0001';
    const WAITING = '00000000-0000-7000-8000-0000000c0002';
    const TIME = '2026-12-31T12:00:00.000Z';

    async function syncedBefore(): Promise<Database> {
      const db = createTestDatabase();
      await migrate(db, [
        meta,
        sync,
        crawlDetails,
        myJoinRequest,
        crawlJoinRequests,
        leavingAndRemoval,
      ]);
      await db.run("INSERT INTO me (id, name, server_name) VALUES (1, 'Ana', 'Ana')");
      await db.run('INSERT INTO crawls (id, name, started_at) VALUES (?, ?, ?)', [
        CRAWL,
        'Stag',
        TIME,
      ]);
      await db.run(
        "INSERT INTO crawl_members (crawl_id, person_id, name, is_admin, joined_at) VALUES (?, 'p', 'Ana', 1, ?)",
        [CRAWL, TIME],
      );
      // A start that waits, and a name that was refused: the entries an older app wrote.
      await db.run('INSERT INTO crawls (id, started_at, pending_action_id) VALUES (?, ?, ?)', [
        WAITING,
        TIME,
        'a',
      ]);
      await insertAction(db, 'a');
      await insertAction(db, 'b', 'refused');
      await db.run("INSERT INTO feed_positions (feed, position) VALUES ('person', 9)");
      await db.run('INSERT INTO feed_positions (feed, position) VALUES (?, 7)', [CRAWL]);
      return db;
    }

    it('sets every feed back to its start and keeps what the device has, the outbox too', async () => {
      const db = await syncedBefore();
      const read = async () => ({
        me: await db.all('SELECT * FROM me'),
        crawls: await db.all('SELECT * FROM crawls ORDER BY id'),
        members: await db.all('SELECT * FROM crawl_members'),
        outbox: await db.all(`SELECT ${OUTBOX_COLUMNS} FROM outbox ORDER BY seq`),
      });
      const before = await read();
      await migrate(db, migrations);
      expect(await read()).toEqual(before);
      expect(before.crawls).toHaveLength(2);
      expect(before.members).toHaveLength(1);
      expect(before.outbox).toHaveLength(2);
      expect(await db.all('SELECT feed, position FROM feed_positions ORDER BY feed')).toEqual([
        { feed: CRAWL, position: 0 },
        { feed: 'person', position: 0 },
      ]);
    });

    it('the entries an older app wrote belong to no crawl, and the numbering goes on', async () => {
      const db = await syncedBefore();
      await migrate(db, migrations);
      expect(await db.all('SELECT id, crawl_id FROM outbox ORDER BY seq')).toEqual([
        { id: 'a', crawl_id: null },
        { id: 'b', crawl_id: null },
      ]);
      await db.run(
        `INSERT INTO outbox (id, type, action, depends_on, status, created_at, crawl_id)
         VALUES ('c', 'check-in', '{}', '[]', 'waiting', ?, ?)`,
        [TIME, CRAWL],
      );
      expect(await db.all('SELECT seq, id, crawl_id FROM outbox ORDER BY seq')).toEqual([
        { seq: 1, id: 'a', crawl_id: null },
        { seq: 2, id: 'b', crawl_id: null },
        { seq: 3, id: 'c', crawl_id: CRAWL },
      ]);
    });

    it('makes crawl_places, empty, keyed by the place, with no position and no merge mark by default', async () => {
      const db = await syncedBefore();
      await migrate(db, migrations);
      expect(await db.all('SELECT * FROM crawl_places')).toEqual([]);
      const insert =
        "INSERT INTO crawl_places (id, crawl_id, name, source) VALUES ('p', ?, ?, 'user')";
      await db.run(insert, [CRAWL, 'Pri Mari']);
      expect(await db.all('SELECT * FROM crawl_places')).toEqual([
        {
          id: 'p',
          crawl_id: CRAWL,
          name: 'Pri Mari',
          lat: null,
          lng: null,
          accuracy_m: null,
          source: 'user',
          source_id: null,
          same_as: null,
          same_as_check_in_id: null,
          pending_action_id: null,
        },
      ]);
      // The ID is the key over all crawls, not per crawl.
      await expect(db.run(insert, [WAITING, 'Other'])).rejects.toThrow(/UNIQUE/);
    });

    it("makes check_ins, empty, keyed by the check-in, and takes nobody's", async () => {
      const db = await syncedBefore();
      await migrate(db, migrations);
      expect(await db.all('SELECT * FROM check_ins')).toEqual([]);
      const insert =
        "INSERT INTO check_ins (id, crawl_id, place_id, happened_at) VALUES ('c', ?, 'p', ?)";
      await db.run(insert, [CRAWL, TIME]);
      expect(await db.all('SELECT * FROM check_ins')).toEqual([
        {
          id: 'c',
          crawl_id: CRAWL,
          place_id: 'p',
          person_id: null,
          name: null,
          happened_at: TIME,
          pending_action_id: null,
        },
      ]);
      await expect(db.run(insert, [WAITING, TIME])).rejects.toThrow(/UNIQUE/);
    });
  });
});
