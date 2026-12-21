import type { Fixture } from './types';

export const counter: Fixture = {
  name: 'counter',
  clock: '2026-12-18T21:40:00.000Z',
  async load(db) {
    await db.run('INSERT INTO meta (key, value) VALUES (?, ?)', ['dev.counter', '41']);
  },
};
