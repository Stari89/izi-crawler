import { REFUSALS } from '@izi-crawler/shared';

import { FIXTURE_CRAWL_ID } from '@/dev/fixture-ids';

import type { Queries } from '../db/types';
import { enqueue } from '../outbox/entries';
import { insertFixtureIdentity } from './named';
import type { Fixture } from './types';

// "Friday night" on a clock from two hours west to nine hours east of UTC; further west it is a
// Friday morning or afternoon, further east a Saturday morning.
const CLOCK = '2026-12-18T21:40:00.000Z';
const STARTED_AT = '2026-12-18T19:10:00.000Z';
const PERSON_ID = '00000000-0000-7000-8000-0000000b0001';
const NAME_ACTION_ID = '00000000-0000-7000-8000-0000000a0011';
const START_ACTION_ID = '00000000-0000-7000-8000-0000000a0012';

async function insertCrawl(
  db: Queries,
  crawl: { startedAt: string; endedAt?: string; pendingActionId?: string },
): Promise<void> {
  const { startedAt, endedAt = null, pendingActionId = null } = crawl;
  await db.run(
    'INSERT INTO crawls (id, started_at, ended_at, pending_action_id) VALUES (?, ?, ?, ?)',
    [FIXTURE_CRAWL_ID, startedAt, endedAt, pendingActionId],
  );
  await db.run(
    `INSERT INTO crawl_members (crawl_id, person_id, name, is_admin, joined_at, pending_action_id)
     VALUES (?, ?, 'Ana', 1, ?, ?)`,
    [FIXTURE_CRAWL_ID, PERSON_ID, startedAt, pendingActionId],
  );
}

const enqueueStart = (db: Queries) =>
  enqueue(db, {
    id: START_ACTION_ID,
    type: 'start-crawl',
    happenedAt: STARTED_AT,
    crawlId: FIXTURE_CRAWL_ID,
  });

// Ana is in a crawl she started, and the server has it.
export const inACrawl: Fixture = {
  name: 'in-a-crawl',
  clock: CLOCK,
  async load(db) {
    await insertFixtureIdentity(db, true);
    await db.run("INSERT INTO me (id, name, server_name) VALUES (1, 'Ana', 'Ana')");
    await insertCrawl(db, { startedAt: STARTED_AT });
    await db.run("INSERT INTO feed_positions (feed, position) VALUES ('person', 3)");
    await db.run('INSERT INTO feed_positions (feed, position) VALUES (?, 2)', [FIXTURE_CRAWL_ID]);
  },
};

// A first crawl started with no connection: the name and the start both wait to be sent.
export const startedOffline: Fixture = {
  name: 'started-offline',
  clock: CLOCK,
  async load(db) {
    await insertFixtureIdentity(db, false);
    await db.run("INSERT INTO me (id, name, name_action_id) VALUES (1, 'Ana', ?)", [
      NAME_ACTION_ID,
    ]);
    await enqueue(db, {
      id: NAME_ACTION_ID,
      type: 'set-name',
      happenedAt: STARTED_AT,
      name: 'Ana',
    });
    await insertCrawl(db, { startedAt: STARTED_AT, pendingActionId: START_ACTION_ID });
    await enqueueStart(db);
  },
};

// A start the server would not take: not a crawl Ana is in, and it shows until it is discarded.
export const startRefused: Fixture = {
  name: 'start-refused',
  clock: CLOCK,
  async load(db) {
    await insertFixtureIdentity(db, true);
    await db.run("INSERT INTO me (id, name, server_name) VALUES (1, 'Ana', 'Ana')");
    await insertCrawl(db, { startedAt: STARTED_AT, pendingActionId: START_ACTION_ID });
    await enqueueStart(db);
    await db.run(
      "UPDATE outbox SET status = 'refused', refusal_code = 'already_in_crawl', refusal_reason = ? WHERE id = ?",
      [REFUSALS.already_in_crawl, START_ACTION_ID],
    );
  },
};

// Ana's crawl of a week ago, ended. She is in no crawl now.
export const endedCrawl: Fixture = {
  name: 'ended-crawl',
  clock: CLOCK,
  async load(db) {
    await insertFixtureIdentity(db, true);
    await db.run("INSERT INTO me (id, name, server_name) VALUES (1, 'Ana', 'Ana')");
    await insertCrawl(db, {
      startedAt: '2026-12-11T19:10:00.000Z',
      endedAt: '2026-12-12T00:30:00.000Z',
    });
    await db.run("INSERT INTO feed_positions (feed, position) VALUES ('person', 4)");
    await db.run('INSERT INTO feed_positions (feed, position) VALUES (?, 3)', [FIXTURE_CRAWL_ID]);
  },
};
