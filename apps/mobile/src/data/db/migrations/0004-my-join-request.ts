import type { Migration } from '../migrate';

// The person's own request to join a crawl, as their feed has it: one row at most. It is all
// the device holds of a crawl the person is not in yet (its name, who started it, how many are
// in it, who answers, and the code that was typed). A row whose status is `let-in` or `ended`
// stays until the next request replaces it: the server sends nothing after that last record.
//
// The feeds are read again from their first change, as migration 3 did and for the same
// reason: `join-request` was passed over until now. One thing shows while they are read: the
// person's feed is written first, with a crawl's record as it was when it started, so a crawl
// that was named later has no name until its own feed's page is written. That is the same
// transaction for the first hundred crawls, and the next request for the rest.
export const myJoinRequest: Migration = {
  version: 4,
  name: 'my-join-request',
  async up(tx) {
    await tx.run(`CREATE TABLE my_join_request (
      id TEXT PRIMARY KEY NOT NULL,
      crawl_id TEXT NOT NULL,
      code TEXT NOT NULL,
      crawl_name TEXT,
      crawl_started_at TEXT NOT NULL,
      started_by_name TEXT,
      member_count INTEGER NOT NULL,
      answered_by TEXT NOT NULL,
      status TEXT NOT NULL,
      asked_at TEXT NOT NULL
    ) STRICT`);
    await tx.run('UPDATE feed_positions SET position = 0');
  },
};
