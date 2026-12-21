import type { Fixture } from './types';

export const empty: Fixture = {
  name: 'empty',
  clock: '2026-12-18T21:40:00.000Z',
  async load() {
    // Writes nothing: a migrated, empty database.
  },
};
