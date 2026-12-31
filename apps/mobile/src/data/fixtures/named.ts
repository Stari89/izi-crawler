import type { Queries } from '../db/types';
import type { Fixture } from './types';

const CLOCK = '2026-12-18T21:40:00.000Z';

// A fixture's identity has no key anywhere: it never signs and never syncs.
export async function insertFixtureIdentity(db: Queries, registered: boolean): Promise<void> {
  await db.run(
    `INSERT INTO identity (id, device_id, person_id, public_key, registered_at, created_at)
     VALUES (1, ?, ?, ?, ?, ?)`,
    [
      '00000000-0000-7000-8000-0000000d0001',
      '00000000-0000-7000-8000-0000000b0001',
      'a-fixture-has-no-key',
      registered ? CLOCK : null,
      CLOCK,
    ],
  );
}

// A person who gave a name, and the server has it. No crawl.
export const named: Fixture = {
  name: 'named',
  clock: CLOCK,
  async load(db) {
    await insertFixtureIdentity(db, true);
    await db.run("INSERT INTO me (id, name, server_name) VALUES (1, 'Ana', 'Ana')");
  },
};
