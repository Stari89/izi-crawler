import type { Migration } from '../migrate';

// The requests to join a crawl that wait for an answer, as the crawl's feed has them: one row
// per request, gone when it was answered or cancelled, or when the crawl ended. The server
// sends a request only to a member who may answer it; what a screen gets is decided once more
// where they are read (`useRequestsToAnswer`).
//
// The feeds are read again from their first change, as migrations 3 and 4 did and for the same
// reason: the crawl feed's `join-request` was passed over until now. While they are read, a
// crawl that was named later has no name for a moment (see migration 4).
export const crawlJoinRequests: Migration = {
  version: 5,
  name: 'crawl-join-requests',
  async up(tx) {
    await tx.run(`CREATE TABLE crawl_join_requests (
      id TEXT PRIMARY KEY NOT NULL,
      crawl_id TEXT NOT NULL,
      name TEXT NOT NULL,
      asked_at TEXT NOT NULL,
      removed_earlier INTEGER NOT NULL
    ) STRICT`);
    await tx.run('UPDATE feed_positions SET position = 0');
  },
};
