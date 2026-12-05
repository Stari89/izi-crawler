import { resolve } from 'node:path';
import { config } from 'dotenv';
import { DataSource } from 'typeorm';
import { validateEnv } from '../config/env.schema.js';
import { buildDataSourceOptions } from './data-source.options.js';

// src/database and dist/database are the same depth: four levels up is the repo root.
// Variables already in process.env win over the file.
config({ path: resolve(import.meta.dirname, '../../../../.env'), override: false, quiet: true });

// CLI entry for the TypeORM CLI (run against the build output).
export default new DataSource(buildDataSourceOptions(validateEnv(process.env)));
