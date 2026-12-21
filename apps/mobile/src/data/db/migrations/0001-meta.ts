import type { Migration } from '../migrate';

export const meta: Migration = {
  version: 1,
  name: 'meta',
  async up(tx) {
    await tx.run('CREATE TABLE meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL) STRICT');
  },
};
