import type { Migration } from '../migrate';

// What only members have of a crawl: the invite code (none once it has ended), who lets people
// in, and who started it. A crawl with no row here has not reached the server, or its feed has
// not been read since this table came.
//
// The feeds are read again from their first change: the device passed `crawl-details` over until
// now and stored the position after it, so nothing would bring those records again. The copy
// tables are kept, not dropped: reading a feed again over rows that are there is safe (a record
// replaces its row, a "gone" deletes it, and a waiting or refused start has no position), and
// after an update with no connection the person still has their name and their crawls.
// Every later migration that adds a change kind, or a field the device stores, ends the same way.
export const crawlDetails: Migration = {
  version: 3,
  name: 'crawl-details',
  async up(tx) {
    await tx.run(`CREATE TABLE crawl_details (
      crawl_id TEXT PRIMARY KEY NOT NULL,
      invite_code TEXT,
      lets_in TEXT NOT NULL,
      started_by_name TEXT
    ) STRICT`);
    await tx.run('UPDATE feed_positions SET position = 0');
  },
};
