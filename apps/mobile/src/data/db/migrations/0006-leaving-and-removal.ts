import type { Migration } from '../migrate';

// `crawls.left_at`: when the person left the crawl, as their own feed's `crawl` record says.
// A crawl they left stays on the device as it was then, and all of it once it has ended.
//
// `removal_notices`: one row per time the person was removed from a crawl, from the person
// feed's `removal` record. It is all the device keeps of that crawl, and it is not a copy of
// server data like the tables around it: `closed` is the person's own, so a migration that
// drops the copy tables keeps this one. The key is the crawl and the moment, so a feed that is
// read again changes nothing, and a closed notice stays closed.
//
// The feeds are read again from their first change, as migrations 3, 4 and 5 did and for the
// same reason: `leftAt` and the `removal` kind were passed over until now.
export const leavingAndRemoval: Migration = {
  version: 6,
  name: 'leaving-and-removal',
  async up(tx) {
    await tx.run('ALTER TABLE crawls ADD COLUMN left_at TEXT');
    await tx.run(`CREATE TABLE removal_notices (
      crawl_id TEXT NOT NULL,
      removed_at TEXT NOT NULL,
      crawl_name TEXT,
      crawl_started_at TEXT NOT NULL,
      closed INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (crawl_id, removed_at)
    ) STRICT`);
    await tx.run('UPDATE feed_positions SET position = 0');
  },
};
