import { randomBytes, randomUUID } from 'node:crypto';
import { crawlChangeSchema } from '@izi-crawler/shared';
import { DataSource, type MigrationInterface, type QueryRunner } from 'typeorm';
import { EnablePostgis1796428800000 } from '../src/database/migrations/1796428800000-EnablePostgis.js';
import { migrations } from '../src/database/migrations/index.js';
import { uuidV7 } from './support/device.js';
import { emptySchema, openTestDataSource, testDataSourceOptions } from './support/test-database.js';

const baseOptions = testDataSourceOptions();

const TABLES = [
  'persons',
  'devices',
  'auth_challenges',
  'crawls',
  'crawl_members',
  'person_changes',
  'crawl_changes',
  'processed_actions',
  'join_requests',
  'crawl_past_members',
  'crawl_places',
  'check_ins',
];

async function existingTables(ds: DataSource): Promise<string[]> {
  const found: string[] = [];
  for (const t of TABLES) {
    const [{ reg }] = await ds.query(`SELECT to_regclass('public.${t}') AS reg`);
    if (reg) found.push(t);
  }
  return found;
}

class ProbeCreate1900000000001 implements MigrationInterface {
  name = 'ProbeCreate1900000000001';
  async up(queryRunner: QueryRunner) {
    await queryRunner.query('CREATE TABLE t_rollback_probe (id int)');
  }
  async down() {}
}

class ProbeFail1900000000002 implements MigrationInterface {
  name = 'ProbeFail1900000000002';
  async up() {
    throw new Error('probe failure');
  }
  async down() {}
}

describe('migrations', () => {
  let ds: DataSource | undefined;

  afterEach(async () => {
    if (ds?.isInitialized) await ds.destroy();
    ds = undefined;
  });

  // The next e2e files share this database: leave it fully migrated.
  afterAll(async () => {
    const last = await openTestDataSource();
    try {
      await emptySchema(last);
      await last.runMigrations();
    } finally {
      await last.destroy();
    }
  });

  async function fresh(options = baseOptions): Promise<DataSource> {
    ds = new DataSource(options);
    await ds.initialize();
    await emptySchema(ds);
    return ds;
  }

  it('applies the real migrations', async () => {
    await fresh();
    await ds!.runMigrations();
    const rows = await ds!.query('SELECT postgis_version() AS v');
    expect(rows).toHaveLength(1);
    const applied = await ds!.query(
      `SELECT 1 FROM migrations WHERE name = 'EnablePostgis1796428800000'`,
    );
    expect(applied).toHaveLength(1);
  });

  it('rolls back a failing batch completely', async () => {
    await fresh({ ...baseOptions, migrations: [ProbeCreate1900000000001, ProbeFail1900000000002] });
    await expect(ds!.runMigrations()).rejects.toThrow('probe failure');
    const [{ reg }] = await ds!.query(`SELECT to_regclass('public.t_rollback_probe') AS reg`);
    expect(reg).toBeNull();
    const [{ exists }] = await ds!.query(
      `SELECT to_regclass('public.migrations') IS NOT NULL AS exists`,
    );
    if (exists) {
      const rows = await ds!.query(
        `SELECT name FROM migrations WHERE name IN ('ProbeCreate1900000000001', 'ProbeFail1900000000002')`,
      );
      expect(rows).toHaveLength(0);
    }
  });

  it('the migrations run on an empty database', async () => {
    await fresh();
    await ds!.runMigrations();
    expect(await existingTables(ds!)).toEqual(TABLES);
  });

  it('the migrations run on a database that has only EnablePostgis', async () => {
    await fresh({ ...baseOptions, migrations: [EnablePostgis1796428800000] });
    await ds!.runMigrations();
    expect(await existingTables(ds!)).toEqual([]);
    await ds!.destroy();
    ds = new DataSource({ ...baseOptions, migrations });
    await ds.initialize();
    await ds.runMigrations();
    expect(await existingTables(ds)).toEqual(TABLES);
  });

  it('auth_challenges, devices and processed_actions have their foreign key indexes', async () => {
    await fresh();
    await ds!.runMigrations();
    const rows: { indexname: string; indexdef: string }[] = await ds!.query(
      `SELECT indexname, indexdef FROM pg_indexes
       WHERE schemaname = 'public' AND indexname = ANY($1::text[]) ORDER BY indexname`,
      [['auth_challenges_device_id', 'devices_person_id', 'processed_actions_person_id']],
    );
    expect(rows.map((r) => r.indexname)).toEqual([
      'auth_challenges_device_id',
      'devices_person_id',
      'processed_actions_person_id',
    ]);
    expect(rows.map((r) => r.indexdef.replace(/^.* ON /, ''))).toEqual([
      'public.auth_challenges USING btree (device_id)',
      'public.devices USING btree (person_id)',
      'public.processed_actions USING btree (person_id)',
    ]);
  });

  describe('InvitesAndSettings, on a database that has crawls', () => {
    const CODE = /^[2-9A-HJ-NP-Z]{6}$/;
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 31, 20, minute));
    // The migrations before this one, and those up to and with it: later ones are left out.
    const index = migrations.findIndex((one) => one.name === 'InvitesAndSettings1798761600000');
    const before = migrations.slice(0, index);
    const upTo = migrations.slice(0, index + 1);

    async function person(d: DataSource, name: string | null): Promise<string> {
      const id = randomUUID();
      await d.query('INSERT INTO persons (id, name, created_at) VALUES ($1, $2, $3)', [
        id,
        name,
        at(0),
      ]);
      return id;
    }

    /** A crawl as feature 1 left it: its members, and the two changes of its start in its feed. */
    async function crawl(
      d: DataSource,
      members: { personId: string; isAdmin: boolean; joinedAt: Date }[],
      endedAt: Date | null = null,
    ): Promise<string> {
      const id = uuidV7();
      await d.query(
        'INSERT INTO crawls (id, started_at, ended_at, feed_seq, created_at) VALUES ($1, $2, $3, 2, $2)',
        [id, at(0), endedAt],
      );
      for (const member of members) {
        await d.query(
          'INSERT INTO crawl_members (crawl_id, person_id, is_admin, joined_at) VALUES ($1, $2, $3, $4)',
          [id, member.personId, member.isAdmin, member.joinedAt],
        );
      }
      for (const [seq, kind] of [
        [1, 'crawl'],
        [2, 'member'],
      ] as const) {
        await d.query(
          `INSERT INTO crawl_changes (crawl_id, seq, kind, record_id, record, created_at)
           VALUES ($1, $2, $3, $1, '{}', $4)`,
          [id, seq, kind, at(0)],
        );
      }
      return id;
    }

    type CrawlRow = {
      invite_code: string | null;
      lets_in: string;
      started_by: string | null;
      feed_seq: string;
    };
    const row = async (d: DataSource, id: string): Promise<CrawlRow> =>
      (
        await d.query(
          'SELECT invite_code, lets_in, started_by, feed_seq FROM crawls WHERE id = $1',
          [id],
        )
      )[0];
    const feed = (
      d: DataSource,
      id: string,
    ): Promise<{ seq: string; kind: string; record_id: string; record: unknown }[]> =>
      d.query(
        'SELECT seq, kind, record_id, record FROM crawl_changes WHERE crawl_id = $1 ORDER BY seq',
        [id],
      );

    it('gives every crawl that is on a code and a crawl-details change, and every crawl its starter', async () => {
      await fresh({ ...baseOptions, migrations: before });
      await ds!.runMigrations();
      const ana = await person(ds!, 'Ana');
      const bea = await person(ds!, null);
      const cene = await person(ds!, 'Cene');
      // Two admins: the earlier one started it. A plain member who joined first did not.
      const shared = await crawl(ds!, [
        { personId: cene, isAdmin: false, joinedAt: at(0) },
        { personId: bea, isAdmin: true, joinedAt: at(5) },
        { personId: ana, isAdmin: true, joinedAt: at(1) },
      ]);
      const unnamedStarter = await crawl(ds!, [{ personId: bea, isAdmin: true, joinedAt: at(0) }]);
      const ended = await crawl(ds!, [{ personId: ana, isAdmin: true, joinedAt: at(0) }], at(30));
      // No admin (it cannot happen, and must not stop the migration), and two admins at one time.
      const noAdmin = await crawl(ds!, [{ personId: cene, isAdmin: false, joinedAt: at(0) }]);
      const tie = await crawl(ds!, [
        { personId: ana, isAdmin: true, joinedAt: at(2) },
        { personId: bea, isAdmin: true, joinedAt: at(2) },
      ]);
      const many: string[] = [];
      for (let n = 0; n < 40; n++) {
        many.push(await crawl(ds!, [{ personId: cene, isAdmin: true, joinedAt: at(0) }]));
      }
      await ds!.destroy();

      ds = new DataSource({ ...baseOptions, migrations: upTo });
      await ds.initialize();
      await ds.runMigrations();

      const sharedRow = await row(ds, shared);
      expect(sharedRow).toMatchObject({ lets_in: 'admins', started_by: ana, feed_seq: '3' });
      expect(sharedRow.invite_code).toMatch(CODE);
      expect(await feed(ds, shared)).toEqual([
        { seq: '1', kind: 'crawl', record_id: shared, record: {} },
        { seq: '2', kind: 'member', record_id: shared, record: {} },
        {
          seq: '3',
          kind: 'crawl-details',
          record_id: shared,
          record: {
            crawlId: shared,
            inviteCode: sharedRow.invite_code,
            letsIn: 'admins',
            startedByName: 'Ana',
          },
        },
      ]);
      expect((await feed(ds, unnamedStarter)).at(-1)!.record).toMatchObject({
        startedByName: null,
      });
      expect(await row(ds, noAdmin)).toMatchObject({ started_by: null, feed_seq: '3' });
      expect((await feed(ds, noAdmin)).at(-1)!.record).toMatchObject({ startedByName: null });
      expect((await row(ds, tie)).started_by).toBe([ana, bea].sort()[0]);
      // What the migration wrote is a change a device can read.
      for (const id of [shared, unnamedStarter, noAdmin, tie, ...many]) {
        const last = (await feed(ds, id)).at(-1)!;
        const onWire = {
          seq: Number(last.seq),
          kind: last.kind,
          id: last.record_id,
          record: last.record,
        };
        expect(last.record_id).toBe(id);
        expect(crawlChangeSchema.safeParse(onWire).success, JSON.stringify(onWire)).toBe(true);
      }

      // An ended crawl gets its starter, and no code and no change.
      expect(await row(ds, ended)).toEqual({
        invite_code: null,
        lets_in: 'admins',
        started_by: ana,
        feed_seq: '2',
      });
      expect(await feed(ds, ended)).toHaveLength(2);

      const codes = [sharedRow.invite_code];
      for (const id of [unnamedStarter, noAdmin, tie, ...many])
        codes.push((await row(ds, id)).invite_code);
      for (const code of codes) expect(code).toMatch(CODE);
      expect(new Set(codes).size).toBe(codes.length);
      // One time for the whole migration.
      const times: unknown[] = await ds.query(
        `SELECT DISTINCT created_at FROM crawl_changes WHERE kind = 'crawl-details'`,
      );
      expect(times).toHaveLength(1);
    });

    it('its down takes the columns away and leaves the feeds as they are, and it runs again', async () => {
      await fresh({ ...baseOptions, migrations: before });
      await ds!.runMigrations();
      const ana = await person(ds!, 'Ana');
      const on = await crawl(ds!, [{ personId: ana, isAdmin: true, joinedAt: at(0) }]);
      await ds!.destroy();
      ds = new DataSource({ ...baseOptions, migrations: upTo });
      await ds.initialize();
      await ds.runMigrations();
      await ds!.undoLastMigration();
      expect((await feed(ds, on)).map((c) => [c.seq, c.kind])).toEqual([
        ['1', 'crawl'],
        ['2', 'member'],
        ['3', 'crawl-details'],
      ]);
      const columns: { column_name: string }[] = await ds!.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name IN ('crawls', 'devices')
           AND column_name IN ('invite_code', 'lets_in', 'started_by', 'invite_misses', 'invite_miss_window_at')`,
      );
      expect(columns).toEqual([]);
      await ds!.runMigrations();
      // Only up to this migration: the tables of the later ones are not there.
      expect(await existingTables(ds!)).toEqual(
        TABLES.filter(
          (t) => !['join_requests', 'crawl_past_members', 'crawl_places', 'check_ins'].includes(t),
        ),
      );
      // The second run gives the crawl a code again, in the feed's next number.
      expect((await row(ds, on)).feed_seq).toBe('4');
      expect((await feed(ds, on)).map((c) => c.seq)).toEqual(['1', '2', '3', '4']);
      expect((await row(ds, on)).invite_code).toMatch(CODE);
    });

    it('the database keeps a code’s shape, one crawl per code, the two answers and a name’s length', async () => {
      await fresh();
      await ds!.runMigrations();
      const d = ds!;
      const add = (values: Record<string, unknown>) => {
        const all = { id: randomUUID(), started_at: at(0), created_at: at(0), ...values };
        const keys = Object.keys(all);
        return d.query(
          `INSERT INTO crawls (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`,
          Object.values(all),
        );
      };
      await expect(add({ invite_code: 'K7P2QX' })).resolves.toBeDefined();
      await expect(add({ invite_code: 'K7P2QX' })).rejects.toMatchObject({
        driverError: { code: '23505', constraint: 'crawls_invite_code' },
      });
      for (const bad of ['K7P2Q', 'K7P2QXZ', 'k7p2qx', 'K7P2Q0', 'K7P2Q1', 'K7P2QI', 'K7P2QO']) {
        await expect(add({ invite_code: bad }), bad).rejects.toMatchObject({
          driverError: { constraint: 'crawls_invite_code_shape' },
        });
      }
      // An ended crawl with a code is allowed: the API of the version before ends one that way.
      await expect(add({ invite_code: 'K7P2QY', ended_at: at(5) })).resolves.toBeDefined();
      // Any number of crawls have no code.
      await expect(add({ ended_at: at(5) })).resolves.toBeDefined();
      await expect(add({ ended_at: at(5) })).resolves.toBeDefined();
      await expect(add({ lets_in: 'members' })).resolves.toBeDefined();
      await expect(add({ lets_in: 'everyone' })).rejects.toMatchObject({
        driverError: { constraint: 'crawls_lets_in' },
      });
      await expect(add({ name: 'x'.repeat(40) })).resolves.toBeDefined();
      for (const name of ['x'.repeat(41), '']) {
        await expect(add({ name })).rejects.toMatchObject({
          driverError: { constraint: 'crawls_name_length' },
        });
      }
      const [fresh_]: { lets_in: string; started_by: null }[] = await d.query(
        `SELECT lets_in, started_by FROM crawls WHERE invite_code = 'K7P2QX'`,
      );
      expect(fresh_).toEqual({ lets_in: 'admins', started_by: null });
    });

    // A foreign key there makes the database lock the starter's row after the crawl's.
    it('the starter is a plain ID: no foreign key points from a crawl at a person', async () => {
      await fresh();
      await ds!.runMigrations();
      const ana = await person(ds!, 'Ana');
      const id = randomUUID();
      await ds!.query(
        'INSERT INTO crawls (id, started_at, created_at, started_by) VALUES ($1, $2, $2, $3)',
        [id, at(0), ana],
      );
      const keys: unknown[] = await ds!.query(
        `SELECT conname FROM pg_constraint
         WHERE contype = 'f' AND conrelid = 'crawls'::regclass`,
      );
      expect(keys).toEqual([]);
      await expect(ds!.query('DELETE FROM persons WHERE id = $1', [ana])).resolves.toBeDefined();
    });

    it('a new device has no misses', async () => {
      await fresh();
      await ds!.runMigrations();
      const ana = await person(ds!, 'Ana');
      await ds!.query(
        'INSERT INTO devices (id, person_id, public_key, created_at) VALUES ($1, $2, $3, $4)',
        [randomUUID(), ana, randomBytes(32), at(0)],
      );
      expect(await ds!.query('SELECT invite_misses, invite_miss_window_at FROM devices')).toEqual([
        { invite_misses: 0, invite_miss_window_at: null },
      ]);
    });
  });

  describe('JoinPrivacy, on a database that has crawls and requests', () => {
    const at = (minute: number) => new Date(Date.UTC(2027, 0, 1, 20, minute));
    const index = migrations.findIndex((one) => one.name === 'JoinPrivacy1798772400000');
    const before = migrations.slice(0, index);
    const upTo = migrations.slice(0, index + 1);

    async function person(d: DataSource, name: string | null): Promise<string> {
      const id = uuidV7();
      await d.query('INSERT INTO persons (id, name, created_at) VALUES ($1, $2, $3)', [
        id,
        name,
        at(0),
      ]);
      return id;
    }

    /** A crawl with its starter as its one member, and a `crawl-details` change in its feed. */
    async function crawl(
      d: DataSource,
      startedBy: string,
      detailsName: string | null,
      endedAt: Date | null = null,
    ): Promise<string> {
      const id = uuidV7();
      await d.query(
        `INSERT INTO crawls (id, started_at, ended_at, feed_seq, created_at, started_by)
         VALUES ($1, $2, $3, 1, $2, $4)`,
        [id, at(0), endedAt, startedBy],
      );
      await d.query(
        'INSERT INTO crawl_members (crawl_id, person_id, is_admin, joined_at) VALUES ($1, $2, true, $3)',
        [id, startedBy, at(0)],
      );
      await d.query(
        `INSERT INTO crawl_changes (crawl_id, seq, kind, record_id, record, created_at)
         VALUES ($1, 1, 'crawl-details', $1, $2, $3)`,
        [
          id,
          { crawlId: id, inviteCode: null, letsIn: 'admins', startedByName: detailsName },
          at(0),
        ],
      );
      return id;
    }

    async function request(
      d: DataSource,
      crawlId: string,
      personId: string,
      status: 'waiting' | 'declined',
      minute: number,
    ): Promise<string> {
      const id = uuidV7();
      await d.query(
        `INSERT INTO join_requests (id, crawl_id, person_id, status, asked_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, crawlId, personId, status, at(minute)],
      );
      return id;
    }

    const feed = (
      d: DataSource,
      id: string,
    ): Promise<{ seq: string; kind: string; record_id: string; record: unknown }[]> =>
      d.query(
        'SELECT seq, kind, record_id, record FROM crawl_changes WHERE crawl_id = $1 ORDER BY seq',
        [id],
      );
    const keptName = async (d: DataSource, id: string): Promise<string | null> =>
      (await d.query('SELECT started_by_name FROM crawls WHERE id = $1', [id]))[0].started_by_name;

    it('gives every crawl the name it keeps for its starter, and writes each waiting request again', async () => {
      await fresh({ ...baseOptions, migrations: before });
      await ds!.runMigrations();
      const ana = await person(ds!, 'Ana');
      const bea = await person(ds!, null);
      const borut = await person(ds!, 'Borut');
      const cene = await person(ds!, 'Cene');
      const dora = await person(ds!, 'Dora');
      const on = await crawl(ds!, ana, 'An older name');
      const unnamed = await crawl(ds!, bea, null);
      // An ended crawl keeps the name it ended with, not the one its starter has now.
      const ended = await crawl(ds!, ana, 'Ana then', at(30));
      const noStarter = await crawl(ds!, ana, 'Ana');
      await ds!.query('UPDATE crawls SET started_by = NULL WHERE id = $1', [noStarter]);
      // Cene asked before Borut; Dora was removed earlier; a declined request is left alone.
      const borutId = await request(ds!, on, borut, 'waiting', 5);
      const ceneId = await request(ds!, on, cene, 'waiting', 4);
      await request(ds!, unnamed, dora, 'declined', 6);
      await request(ds!, ended, dora, 'waiting', 7);
      await ds!.query(
        `INSERT INTO crawl_past_members (crawl_id, person_id, how, at, feed_seq_at)
         VALUES ($1, $2, 'removed', $3, 1)`,
        [on, cene, at(3)],
      );
      await ds!.destroy();

      ds = new DataSource({ ...baseOptions, migrations: upTo });
      await ds.initialize();
      await ds.runMigrations();

      expect(await keptName(ds, on)).toBe('Ana');
      expect(await keptName(ds, unnamed)).toBeNull();
      expect(await keptName(ds, ended)).toBe('Ana then');
      expect(await keptName(ds, noStarter)).toBeNull();

      const written = (await feed(ds, on)).slice(1);
      const record = (id: string, name: string, removedEarlier: boolean, minute: number) => ({
        id,
        crawlId: on,
        name,
        askedAt: at(minute).toISOString(),
        removedEarlier,
      });
      expect(written).toEqual([
        { seq: '2', kind: 'join-request', record_id: ceneId, record: null },
        {
          seq: '3',
          kind: 'join-request',
          record_id: ceneId,
          record: record(ceneId, 'Cene', true, 4),
        },
        { seq: '4', kind: 'join-request', record_id: borutId, record: null },
        {
          seq: '5',
          kind: 'join-request',
          record_id: borutId,
          record: record(borutId, 'Borut', false, 5),
        },
      ]);
      expect((await ds.query('SELECT feed_seq FROM crawls WHERE id = $1', [on]))[0].feed_seq).toBe(
        '5',
      );
      // What the migration wrote is a change a device can read.
      for (const change of written) {
        const onWire = {
          seq: Number(change.seq),
          kind: change.kind,
          id: change.record_id,
          ...(change.record === null ? { gone: true } : { record: change.record }),
        };
        expect(crawlChangeSchema.safeParse(onWire).success, JSON.stringify(onWire)).toBe(true);
      }
      // No other feed is written: not for a declined request, and not in an ended crawl.
      for (const id of [unnamed, ended, noStarter]) expect(await feed(ds, id)).toHaveLength(1);
    });

    it('takes the newest name of an ended crawl, keeps a returning leaver plain, and numbers each crawl by itself', async () => {
      await fresh({ ...baseOptions, migrations: before });
      await ds!.runMigrations();
      const ana = await person(ds!, 'Ana');
      const borut = await person(ds!, null);
      const cene = await person(ds!, 'Cene');
      // An ended crawl with two details: the later one counts.
      const ended = await crawl(ds!, ana, 'First', at(30));
      await ds!.query(
        `INSERT INTO crawl_changes (crawl_id, seq, kind, record_id, record, created_at)
         VALUES ($1, 2, 'crawl-details', $1, $2, $3)`,
        [
          ended,
          { crawlId: ended, inviteCode: null, letsIn: 'admins', startedByName: 'Last' },
          at(1),
        ],
      );
      await ds!.query('UPDATE crawls SET feed_seq = 2 WHERE id = $1', [ended]);
      // An ended crawl whose starter deleted their data under the API before: the name its
      // details still hold is not taken back, and goes from the details.
      const endedNoStarter = await crawl(ds!, ana, 'Deleted', at(30));
      await ds!.query('UPDATE crawls SET started_by = NULL WHERE id = $1', [endedNoStarter]);
      // Two crawls with a waiting request each: Borut, who has no name and left the first one
      // earlier (which is not "removed earlier"), and Cene.
      const one = await crawl(ds!, ana, 'Ana');
      const two = await crawl(ds!, ana, 'Ana');
      const borutId = await request(ds!, one, borut, 'waiting', 5);
      const ceneId = await request(ds!, two, cene, 'waiting', 6);
      await ds!.query(
        `INSERT INTO crawl_past_members (crawl_id, person_id, how, at, feed_seq_at)
         VALUES ($1, $2, 'left', $3, 1)`,
        [one, borut, at(3)],
      );
      // A member record of someone who has no row any more, beside one of someone who has.
      const gone = uuidV7();
      for (const [seq, id, name] of [
        [2, gone, 'Deleted earlier'],
        [3, ana, 'Ana'],
      ] as const) {
        await ds!.query(
          `INSERT INTO crawl_changes (crawl_id, seq, kind, record_id, record, created_at)
           VALUES ($1, $2, 'member', $3, $4, $5)`,
          [two, seq, id, { crawlId: two, personId: id, name, isAdmin: false }, at(1)],
        );
      }
      await ds!.query('UPDATE crawls SET feed_seq = 3 WHERE id = $1', [two]);
      await ds!.destroy();

      ds = new DataSource({ ...baseOptions, migrations: upTo });
      await ds.initialize();
      await ds.runMigrations();

      expect(await keptName(ds, ended)).toBe('Last');
      expect(await keptName(ds, endedNoStarter)).toBeNull();
      expect((await feed(ds, endedNoStarter))[0]!.record).toMatchObject({ startedByName: null });
      expect((await feed(ds, ended)).map((c) => c.record)).toMatchObject([
        { startedByName: 'First' },
        { startedByName: 'Last' },
      ]);
      expect((await feed(ds, one)).slice(1)).toMatchObject([
        { seq: '2', record_id: borutId, record: null },
        { seq: '3', record_id: borutId, record: { name: '', removedEarlier: false } },
      ]);
      expect((await feed(ds, two)).slice(1)).toMatchObject([
        { seq: '2', record_id: gone, record: { name: null, personId: gone } },
        { seq: '3', record_id: ana, record: { name: 'Ana' } },
        { seq: '4', record_id: ceneId, record: null },
        { seq: '5', record_id: ceneId, record: { name: 'Cene', removedEarlier: false } },
      ]);
      expect((await feed(ds, two))[0]!.record).toMatchObject({ startedByName: 'Ana' });
    });

    it('its down takes the column away and leaves the feeds as they are', async () => {
      await fresh({ ...baseOptions, migrations: upTo });
      await ds!.runMigrations();
      await ds!.undoLastMigration();
      const columns: unknown[] = await ds!.query(
        `SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'crawls'
           AND column_name = 'started_by_name'`,
      );
      expect(columns).toEqual([]);
      await ds!.runMigrations();
    });
  });

  describe('constraints and cascades', () => {
    async function migrated(): Promise<DataSource> {
      await fresh();
      await ds!.runMigrations();
      return ds!;
    }

    async function addPerson(d: DataSource, name: string | null = 'Ana') {
      const id = randomUUID();
      await d.query(`INSERT INTO persons (id, name, created_at) VALUES ($1, $2, now())`, [
        id,
        name,
      ]);
      return id;
    }

    async function addDevice(d: DataSource, personId: string, key = randomBytes(32)) {
      const id = randomUUID();
      await d.query(
        `INSERT INTO devices (id, person_id, public_key, created_at) VALUES ($1, $2, $3, now())`,
        [id, personId, key],
      );
      return id;
    }

    async function count(d: DataSource, table: string) {
      const [{ n }] = await d.query(`SELECT count(*)::int AS n FROM ${table}`);
      return n as number;
    }

    it("a person's name of 41 characters is refused by the database", async () => {
      const d = await migrated();
      await expect(addPerson(d, 'x'.repeat(41))).rejects.toThrow();
      await expect(addPerson(d, '')).rejects.toThrow();
      await expect(addPerson(d, 'x'.repeat(40))).resolves.toBeTruthy();
      await expect(addPerson(d, null)).resolves.toBeTruthy();
    });

    it('a second device with the same public key is refused', async () => {
      const d = await migrated();
      const person = await addPerson(d);
      const key = randomBytes(32);
      await addDevice(d, person, key);
      await expect(addDevice(d, person, key)).rejects.toThrow();
      await expect(addDevice(d, person, randomBytes(31))).rejects.toThrow();
    });

    it('deleting a person deletes its devices, challenges, memberships, processed actions and changes', async () => {
      const d = await migrated();
      const person = await addPerson(d);
      const device = await addDevice(d, person);
      const crawl = randomUUID();
      await d.query(`INSERT INTO crawls (id, started_at, created_at) VALUES ($1, now(), now())`, [
        crawl,
      ]);
      await d.query(
        `INSERT INTO auth_challenges (id, device_id, nonce, expires_at) VALUES ($1, $2, $3, now())`,
        [randomUUID(), device, randomBytes(32)],
      );
      await d.query(
        `INSERT INTO crawl_members (crawl_id, person_id, is_admin, joined_at) VALUES ($1, $2, true, now())`,
        [crawl, person],
      );
      await d.query(
        `INSERT INTO processed_actions (action_id, person_id, type, status, received_at) VALUES ($1, $2, 'x', 'accepted', now())`,
        [randomUUID(), person],
      );
      await d.query(
        `INSERT INTO person_changes (person_id, seq, kind, record_id, record, created_at) VALUES ($1, 1, 'k', $2, '{}', now())`,
        [person, randomUUID()],
      );
      await d.query(`DELETE FROM persons WHERE id = $1`, [person]);
      for (const t of [
        'devices',
        'auth_challenges',
        'crawl_members',
        'processed_actions',
        'person_changes',
      ]) {
        expect(await count(d, t), t).toBe(0);
      }
      expect(await count(d, 'crawls')).toBe(1);
    });

    it('deleting a crawl deletes its members and changes', async () => {
      const d = await migrated();
      const person = await addPerson(d);
      const crawl = randomUUID();
      await d.query(`INSERT INTO crawls (id, started_at, created_at) VALUES ($1, now(), now())`, [
        crawl,
      ]);
      await d.query(
        `INSERT INTO crawl_members (crawl_id, person_id, is_admin, joined_at) VALUES ($1, $2, true, now())`,
        [crawl, person],
      );
      await d.query(
        `INSERT INTO crawl_changes (crawl_id, seq, kind, record_id, record, created_at) VALUES ($1, 1, 'k', $2, NULL, now())`,
        [crawl, randomUUID()],
      );
      await d.query(`DELETE FROM crawls WHERE id = $1`, [crawl]);
      expect(await count(d, 'crawl_members')).toBe(0);
      expect(await count(d, 'crawl_changes')).toBe(0);
      expect(await count(d, 'persons')).toBe(1);
    });

    describe('places and check-ins', () => {
      async function addCrawl(d: DataSource): Promise<string> {
        const id = randomUUID();
        await d.query(`INSERT INTO crawls (id, started_at, created_at) VALUES ($1, now(), now())`, [
          id,
        ]);
        return id;
      }
      type Place = { name: string; lat: number | null; lng: number | null; acc: number | null };
      async function addPlace(d: DataSource, crawlId: string, place: Partial<Place> = {}) {
        const id = randomUUID();
        const { name, lat, lng, acc } = { name: 'Mara', lat: null, lng: null, acc: null, ...place };
        await d.query(
          `INSERT INTO crawl_places (id, crawl_id, name, lat, lng, accuracy_m, source, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'user', now())`,
          [id, crawlId, name, lat, lng, acc],
        );
        return id;
      }
      const addCheckIn = (d: DataSource, crawlId: string, placeId: string, personId?: string) =>
        d.query(
          `INSERT INTO check_ins (id, crawl_id, place_id, person_id, happened_at, received_at)
           VALUES ($1, $2, $3, $4, now(), now())`,
          [randomUUID(), crawlId, placeId, personId ?? null],
        );

      it('a place has a name of 1 to 60 characters', async () => {
        const d = await migrated();
        const crawl = await addCrawl(d);
        await expect(addPlace(d, crawl, { name: '' })).rejects.toThrow();
        await expect(addPlace(d, crawl, { name: 'x'.repeat(61) })).rejects.toThrow();
        await expect(addPlace(d, crawl, { name: 'x'.repeat(60) })).resolves.toBeTruthy();
      });

      it('a position is whole and on the globe, and only a position has an accuracy', async () => {
        const d = await migrated();
        const crawl = await addCrawl(d);
        for (const bad of [
          { lat: 46 },
          { lng: 14 },
          { lat: 91, lng: 14 },
          { lat: 46, lng: -181 },
          { acc: 5 },
          { lat: 46, lng: 14, acc: -1 },
        ]) {
          await expect(addPlace(d, crawl, bad), JSON.stringify(bad)).rejects.toThrow();
        }
        await expect(addPlace(d, crawl, { lat: 46, lng: 14, acc: 5 })).resolves.toBeTruthy();
        await expect(addPlace(d, crawl, { lat: -90, lng: 180 })).resolves.toBeTruthy();
      });

      it('a check-in needs its place, and a place with a check-in cannot be deleted by itself', async () => {
        const d = await migrated();
        const crawl = await addCrawl(d);
        const place = await addPlace(d, crawl);
        await expect(addCheckIn(d, crawl, randomUUID())).rejects.toThrow();
        await addCheckIn(d, crawl, place);
        await expect(d.query('DELETE FROM crawl_places WHERE id = $1', [place])).rejects.toThrow();
      });

      it('deleting a crawl deletes its places and check-ins, and deleting a person deletes neither', async () => {
        const d = await migrated();
        const person = await addPerson(d);
        const crawl = await addCrawl(d);
        const other = await addCrawl(d);
        const place = await addPlace(d, crawl);
        await d.query('UPDATE crawl_places SET created_by = $1', [person]);
        await addCheckIn(d, crawl, place, person);
        await addCheckIn(d, crawl, await addPlace(d, crawl), person);
        await addCheckIn(d, other, await addPlace(d, other));

        // No foreign key names a person: the API makes the rows nobody's itself.
        await d.query('DELETE FROM persons WHERE id = $1', [person]);
        expect([await count(d, 'crawl_places'), await count(d, 'check_ins')]).toEqual([3, 3]);

        await d.query('DELETE FROM crawls WHERE id = $1', [crawl]);
        expect([await count(d, 'crawl_places'), await count(d, 'check_ins')]).toEqual([1, 1]);
      });

      it('has the indexes the API reads by', async () => {
        const d = await migrated();
        const rows: { indexname: string; indexdef: string }[] = await d.query(
          `SELECT indexname, indexdef FROM pg_indexes
           WHERE tablename IN ('crawl_places', 'check_ins') ORDER BY indexname`,
        );
        const defs = Object.fromEntries(rows.map((row) => [row.indexname, row.indexdef]));
        expect(defs.crawl_places_crawl_id).toMatch(/\(crawl_id\)$/);
        expect(defs.check_ins_crawl_time).toMatch(/\(crawl_id, happened_at, id\)$/);
        expect(defs.check_ins_place_id).toMatch(/\(place_id\)$/);
        expect(defs.check_ins_person_id).toMatch(/\(person_id\) WHERE \(person_id IS NOT NULL\)$/);
      });

      it('its down takes both tables away, and it runs again', async () => {
        const d = await migrated();
        // The migration after it (undo and venue) goes first.
        await d.undoLastMigration();
        await d.undoLastMigration();
        expect(await existingTables(d)).toEqual(
          TABLES.filter((t) => t !== 'crawl_places' && t !== 'check_ins'),
        );
        await d.runMigrations();
        expect(await existingTables(d)).toEqual(TABLES);
      });
    });

    describe('undo and venue', () => {
      const columns = async (d: DataSource) =>
        (
          (await d.query(
            `SELECT table_name || '.' || column_name AS name, data_type, is_nullable, column_default
             FROM information_schema.columns
             WHERE (table_name, column_name) IN (('check_ins', 'undone_at'),
                                                 ('crawls', 'venue_change_records'))
             ORDER BY 1`,
          )) as { name: string; data_type: string; is_nullable: string; column_default: unknown }[]
        ).map((c) => [c.name, c.data_type, c.is_nullable, c.column_default]);

      it('a check-in can be marked undone, and a crawl counts the records of its venue changes from 0', async () => {
        const d = await migrated();
        expect(await columns(d)).toEqual([
          ['check_ins.undone_at', 'timestamp with time zone', 'YES', null],
          ['crawls.venue_change_records', 'integer', 'NO', '0'],
        ]);
      });

      it('a crawl and a check-in from before it get 0 and no mark', async () => {
        const d = await migrated();
        await d.undoLastMigration();
        const crawl = randomUUID();
        const place = randomUUID();
        const checkIn = randomUUID();
        await d.query(`INSERT INTO crawls (id, started_at, created_at) VALUES ($1, now(), now())`, [
          crawl,
        ]);
        await d.query(
          `INSERT INTO crawl_places (id, crawl_id, name, source, created_at)
           VALUES ($1, $2, 'Mara', 'user', now())`,
          [place, crawl],
        );
        await d.query(
          `INSERT INTO check_ins (id, crawl_id, place_id, happened_at, received_at)
           VALUES ($1, $2, $3, now(), now())`,
          [checkIn, crawl, place],
        );

        await d.runMigrations();

        expect(await d.query('SELECT venue_change_records FROM crawls')).toEqual([
          { venue_change_records: 0 },
        ]);
        expect(await d.query('SELECT undone_at FROM check_ins')).toEqual([{ undone_at: null }]);
      });

      it('its down takes both columns away, and it runs again', async () => {
        const d = await migrated();
        await d.undoLastMigration();
        expect(await columns(d)).toEqual([]);
        await d.runMigrations();
        expect(await columns(d)).toHaveLength(2);
      });
    });
  });
});
