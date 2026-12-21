import { randomBytes, randomUUID } from 'node:crypto';
import { DataSource, type MigrationInterface, type QueryRunner } from 'typeorm';
import { EnablePostgis1796428800000 } from '../src/database/migrations/1796428800000-EnablePostgis.js';
import { migrations } from '../src/database/migrations/index.js';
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
  });
});
