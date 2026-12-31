import { enqueue } from '../outbox/entries';
import { insertFixtureIdentity } from './named';
import type { Fixture } from './types';

const CLOCK = '2026-12-18T21:40:00.000Z';
const ACTION_ID = '00000000-0000-7000-8000-0000000a0001';

// A name given with no connection: shown, and waiting to be sent.
export const nameWaiting: Fixture = {
  name: 'name-waiting',
  clock: CLOCK,
  async load(db) {
    await insertFixtureIdentity(db, false);
    await db.run("INSERT INTO me (id, name, name_action_id) VALUES (1, 'Ana', ?)", [ACTION_ID]);
    await enqueue(db, { id: ACTION_ID, type: 'set-name', happenedAt: CLOCK, name: 'Ana' });
  },
};
