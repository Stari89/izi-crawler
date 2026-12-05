import { resolve } from 'node:path';
import { config } from 'dotenv';
import { DataSource, type MigrationInterface, type QueryRunner } from 'typeorm';
import { validateEnv } from '../src/config/env.schema.js';
import { buildDataSourceOptions } from '../src/database/data-source.options.js';

config({ path: resolve(import.meta.dirname, '../../../.env'), override: false, quiet: true });

const testDbName = process.env.DB_NAME_TEST;
if (!testDbName) throw new Error('DB_NAME_TEST must be set in the root .env');
if (testDbName === process.env.DB_NAME) throw new Error('DB_NAME_TEST must differ from DB_NAME');

const baseOptions = buildDataSourceOptions({
  ...validateEnv(process.env),
  DB_NAME: testDbName,
});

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

async function cleanUp(ds: DataSource) {
  await ds.query('DROP TABLE IF EXISTS t_rollback_probe');
  const [{ exists }] = await ds.query(
    `SELECT to_regclass('public.migrations') IS NOT NULL AS exists`,
  );
  if (exists) {
    await ds.query(
      `DELETE FROM migrations WHERE name IN ('ProbeCreate1900000000001', 'ProbeFail1900000000002')`,
    );
  }
}

describe('migrations', () => {
  let ds: DataSource | undefined;

  afterEach(async () => {
    if (ds?.isInitialized) {
      await cleanUp(ds);
      await ds.destroy();
    }
    ds = undefined;
  });

  it('applies the real migrations', async () => {
    ds = new DataSource(baseOptions);
    await ds.initialize();
    await cleanUp(ds);
    // Start clean so the migration really has to run.
    await ds.query('DROP EXTENSION IF EXISTS postgis CASCADE');
    // The migrations table does not exist yet on a fresh test database.
    const [{ exists }] = await ds.query(
      `SELECT to_regclass('public.migrations') IS NOT NULL AS exists`,
    );
    if (exists) {
      await ds.query(`DELETE FROM migrations WHERE name = 'EnablePostgis1796428800000'`);
    }
    await ds.runMigrations();
    const rows = await ds.query('SELECT postgis_version() AS v');
    expect(rows).toHaveLength(1);
    const applied = await ds.query(
      `SELECT 1 FROM migrations WHERE name = 'EnablePostgis1796428800000'`,
    );
    expect(applied).toHaveLength(1);
  });

  it('rolls back a failing batch completely', async () => {
    ds = new DataSource({
      ...baseOptions,
      migrations: [ProbeCreate1900000000001, ProbeFail1900000000002],
    });
    await ds.initialize();
    await cleanUp(ds);
    await expect(ds.runMigrations()).rejects.toThrow('probe failure');
    const [{ reg }] = await ds.query(`SELECT to_regclass('public.t_rollback_probe') AS reg`);
    expect(reg).toBeNull();
    const rows = await ds.query(
      `SELECT name FROM migrations WHERE name IN ('ProbeCreate1900000000001', 'ProbeFail1900000000002')`,
    );
    expect(rows).toHaveLength(0);
  });
});
