import { createDatabase } from '../database';
import type { Database } from '../types';
import { createNodeEngine } from './node-engine';

export function createTestDatabase(): Database {
  return createDatabase(createNodeEngine());
}
