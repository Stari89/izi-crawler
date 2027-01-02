import type { Migration } from '../migrate';

// `crawl_places`: the places a crawl stopped at, from the crawl feed's `place` records, and the
// ones this device made with a check-in that has not reached the server (`pending_action_id`).
// A place never changes but for its merge mark (`same_as`, `same_as_check_in_id`). `accuracy_m`
// is the device's own reading of a place it made, kept so that a later check-in there can send
// the whole place again; a place from the server has none (no record carries it).
//
// `check_ins`: who said the crew is at which place, and when, from the `check-in` records, and
// this person's own unsent ones. A stop is stored nowhere: every screen works the stops out from
// these rows (`workOutStops`). A check-in that was undone has no row.
//
// Both are copies of server data, like the tables of migration 2: a later migration drops them
// only together with those, and then rebuilds the waiting rows from the outbox (a check-in's
// action holds its whole place).
//
// `outbox.crawl_id`: the crawl an action belongs to, null for one that belongs to none (a name,
// the start of a crawl). When a crawl goes from the device (the person was removed from it),
// the entries with its ID go with it.
//
// The feeds are read again from their first change, as migrations 3 to 6 did and for the same
// reason: the `place` and `check-in` kinds were passed over until now.
export const checkIns: Migration = {
  version: 7,
  name: 'check-ins',
  async up(tx) {
    await tx.run(`CREATE TABLE crawl_places (
      id TEXT PRIMARY KEY NOT NULL,
      crawl_id TEXT NOT NULL,
      name TEXT NOT NULL,
      lat REAL,
      lng REAL,
      accuracy_m REAL,
      source TEXT NOT NULL,
      source_id TEXT,
      same_as TEXT,
      same_as_check_in_id TEXT,
      pending_action_id TEXT
    ) STRICT`);
    await tx.run('CREATE INDEX crawl_places_crawl_id ON crawl_places (crawl_id)');
    await tx.run(`CREATE TABLE check_ins (
      id TEXT PRIMARY KEY NOT NULL,
      crawl_id TEXT NOT NULL,
      place_id TEXT NOT NULL,
      person_id TEXT,
      name TEXT,
      happened_at TEXT NOT NULL,
      pending_action_id TEXT
    ) STRICT`);
    await tx.run('CREATE INDEX check_ins_crawl_id ON check_ins (crawl_id)');
    await tx.run('ALTER TABLE outbox ADD COLUMN crawl_id TEXT');
    await tx.run('UPDATE feed_positions SET position = 0');
  },
};
