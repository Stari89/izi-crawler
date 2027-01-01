import type { Migration } from '../migrate';

// A later migration never drops identity or outbox. me, crawls, crawl_members, feed_positions
// and crawl_details (migration 3) are the copy of server data and are dropped only all together.
// The waiting rows are then rebuilt from the outbox: a waiting or refused crawl and a waiting
// name exist only as those rows and their outbox entries. A migration that only needs the feeds
// read again sets the positions to 0 and keeps the tables (see migration 3).
export const sync: Migration = {
  version: 2,
  name: 'sync',
  async up(tx) {
    await tx.run(`CREATE TABLE identity (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      device_id TEXT NOT NULL,
      person_id TEXT NOT NULL,
      public_key TEXT NOT NULL,
      registered_at TEXT,
      created_at TEXT NOT NULL
    ) STRICT`);
    await tx.run(`CREATE TABLE outbox (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL,
      action TEXT NOT NULL,
      depends_on TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('waiting','refused')),
      refusal_code TEXT,
      refusal_reason TEXT,
      first_sent_at TEXT,
      created_at TEXT NOT NULL
    ) STRICT`);
    await tx.run(`CREATE TABLE me (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      name TEXT,
      server_name TEXT,
      name_action_id TEXT
    ) STRICT`);
    await tx.run(`CREATE TABLE crawls (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      pending_action_id TEXT
    ) STRICT`);
    await tx.run(`CREATE TABLE crawl_members (
      crawl_id TEXT NOT NULL,
      person_id TEXT NOT NULL,
      name TEXT,
      is_admin INTEGER NOT NULL,
      joined_at TEXT NOT NULL,
      pending_action_id TEXT,
      PRIMARY KEY (crawl_id, person_id)
    ) STRICT`);
    await tx.run(
      'CREATE TABLE feed_positions (feed TEXT PRIMARY KEY NOT NULL, position INTEGER NOT NULL) STRICT',
    );
  },
};
