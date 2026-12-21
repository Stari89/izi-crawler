import { resolve } from 'node:path';
import { config } from 'dotenv';
import { DataSource } from 'typeorm';
import { validateEnv } from '../../src/config/env.schema.js';
import { buildDataSourceOptions } from '../../src/database/data-source.options.js';

config({ path: resolve(import.meta.dirname, '../../../../.env'), override: false, quiet: true });

/** Options for the test database. Always DB_NAME_TEST, never DB_NAME. */
export function testDataSourceOptions() {
  const testDbName = process.env.DB_NAME_TEST;
  if (!testDbName) throw new Error('DB_NAME_TEST must be set in the root .env');
  if (testDbName === process.env.DB_NAME) throw new Error('DB_NAME_TEST must differ from DB_NAME');
  return buildDataSourceOptions({ ...validateEnv(process.env), DB_NAME: testDbName });
}

export async function openTestDataSource(): Promise<DataSource> {
  const ds = new DataSource(testDataSourceOptions());
  await ds.initialize();
  return ds;
}

/** Drops everything, including the PostGIS extension and the migrations table. */
export async function emptySchema(ds: DataSource): Promise<void> {
  await ds.query('DROP SCHEMA public CASCADE');
  await ds.query('CREATE SCHEMA public');
}

/** Removes all rows from the identity and crawl tables, and from everything that hangs off them. */
export async function clearData(ds: DataSource): Promise<void> {
  await ds.query('TRUNCATE persons, crawls CASCADE');
}
