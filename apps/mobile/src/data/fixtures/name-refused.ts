import { enqueue } from '../outbox/entries';
import { insertFixtureIdentity } from './named';
import type { Fixture } from './types';

const CLOCK = '2026-12-18T21:40:00.000Z';
const ACTION_ID = '00000000-0000-7000-8000-0000000a0002';

// A person named Ana whose new name the server would not take: the name is Ana again, and the
// refusal shows until it is discarded.
export const nameRefused: Fixture = {
  name: 'name-refused',
  clock: CLOCK,
  async load(db) {
    await insertFixtureIdentity(db, true);
    await db.run(
      "INSERT INTO me (id, name, server_name, name_action_id) VALUES (1, 'Ana', 'Ana', ?)",
      [ACTION_ID],
    );
    await enqueue(db, { id: ACTION_ID, type: 'set-name', happenedAt: CLOCK, name: 'Ana K' });
    await db.run(
      "UPDATE outbox SET status = 'refused', refusal_code = 'name_length', refusal_reason = 'A name is 1 to 40 characters' WHERE id = ?",
      [ACTION_ID],
    );
  },
};
