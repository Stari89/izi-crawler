import { DatabaseSync } from 'node:sqlite';
import type { Engine, Row, SqlValue } from '../types';

// An in-memory node:sqlite engine, for tests.
export function createNodeEngine(): Engine {
  const sqlite = new DatabaseSync(':memory:');
  return {
    async run(sql, params) {
      sqlite.prepare(sql).run(...(params as SqlValue[]));
    },
    async all(sql, params) {
      return sqlite.prepare(sql).all(...(params as SqlValue[])) as Row[];
    },
    async close() {
      sqlite.close();
    },
  };
}
