import type { DataSourceOptions } from 'typeorm';
import type { Env } from '../config/env.schema.js';
import { migrations } from './migrations/index.js';

export function buildDataSourceOptions(
  env: Pick<Env, 'DB_HOST' | 'DB_PORT' | 'DB_USERNAME' | 'DB_PASSWORD' | 'DB_NAME'>,
): DataSourceOptions {
  return {
    type: 'postgres',
    host: env.DB_HOST,
    port: env.DB_PORT,
    username: env.DB_USERNAME,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
    synchronize: false,
    // All pending migrations run in one transaction: all or nothing.
    migrationsTransactionMode: 'all',
    migrations,
    // Entities are registered through the Nest module (autoLoadEntities).
    entities: [],
  };
}
