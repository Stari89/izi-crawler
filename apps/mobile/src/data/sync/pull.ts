import {
  type CrawlDetailsRecord,
  type CrawlJoinRequestRecord,
  type CrawlRecord,
  type MemberRecord,
  type MyJoinRequestRecord,
  PULL_MAX_CRAWLS,
  type PullRequest,
  type ReceivedCrawlChange,
  type ReceivedCrawlFeedResult,
  type ReceivedPersonChange,
  type ReceivedPullResponse,
} from '@izi-crawler/shared';

import type { Database, Queries } from '../db/types';
import { keepWaitingNameOnMyMemberRows, writeServerName } from '../me';
import { ApiResponseError, type SyncApi } from './api';
import type { Session } from './session';

// 'live': only the feeds of crawls that are on, for the poll that runs every few seconds while a
// crawl's screen is open. A full pull asks every crawl the device holds, ended ones too.
export type PullScope = 'all' | 'live';
type Deps = { database: Database; api: SyncApi; session: Session; scope?: PullScope };
type OkCrawl = Extract<ReceivedCrawlFeedResult, { status: 'ok' }>;

// The row of the person's feed. Every other row is a crawl's, named by its ID.
const PERSON_FEED = 'person';
const MAX_REQUESTS = 1000;

// Reads the person's feed and the feed of every crawl it names to their ends. Each answer is
// written in one transaction with its positions, so an error loses nothing: the next pull goes on
// from the last answer written. A change this version of the app cannot read is skipped, and its
// number still counts.
// Nothing here guards against two calls at the same time: the caller runs one at a time.
export async function pullFeeds({ database, api, session, scope = 'all' }: Deps): Promise<void> {
  // The crawls read to their end in this pull.
  const done = new Set<string>();
  // The crawls this pull has asked for. A 'live' pull reads each of them to its end, also one
  // that ended on the way: what is left of its feed would otherwise wait for a full cycle.
  const begun = new Set<string>();
  for (let count = 0; count < MAX_REQUESTS; count++) {
    const request = await nextRequest(database, done, begun, scope);
    for (const { crawlId } of request.crawls) begun.add(crawlId);
    const response = await session.withToken((accessToken) => api.pull(accessToken, request));
    checkAnswer(request, response);
    const { read, removed } = await database.transaction((tx) =>
      writeAnswer(tx, request, response),
    );
    // First the removed ones: a crawl that was removed and named again has to be read again.
    for (const crawlId of removed) done.delete(crawlId);
    for (const crawlId of read) done.add(crawlId);
    if (!response.person.more && (await crawlsToAsk(database, done, begun, scope)).length === 0)
      return;
  }
  throw new Error(`The feeds did not end after ${MAX_REQUESTS} requests`);
}

async function crawlsToAsk(
  db: Queries,
  done: ReadonlySet<string>,
  begun: ReadonlySet<string>,
  scope: PullScope,
): Promise<PullRequest['crawls']> {
  const rows = await db.all<{ feed: string; position: number; is_on: number }>(
    `SELECT feed, position,
            feed IN (SELECT id FROM crawls WHERE ended_at IS NULL) AS is_on
     FROM feed_positions WHERE feed <> ? ORDER BY feed`,
    [PERSON_FEED],
  );
  return rows
    .filter(({ feed, is_on }) => scope === 'all' || is_on === 1 || begun.has(feed))
    .filter(({ feed }) => !done.has(feed))
    .map(({ feed, position }) => ({ crawlId: feed, after: position }));
}

async function nextRequest(
  db: Queries,
  done: ReadonlySet<string>,
  begun: ReadonlySet<string>,
  scope: PullScope,
): Promise<PullRequest> {
  const after = (await positionOf(db, PERSON_FEED)) ?? 0;
  const crawls = await crawlsToAsk(db, done, begun, scope);
  return { person: { after }, crawls: crawls.slice(0, PULL_MAX_CRAWLS) };
}

// A feed's numbers have no gaps, so a page starts right after the position asked from. It starts
// at 1 instead when the server started its feed again, and then it ends below that position.
function isBrokenPage(
  { changes, position }: { changes: { seq: number }[]; position: number },
  after: number,
): boolean {
  const first = changes[0];
  if (!first) return false;
  if (changes.some(({ seq }, i) => seq !== first.seq + i)) return true;
  const last = changes[changes.length - 1]!.seq;
  const isRestart = first.seq === 1 && last < after;
  return position !== last || (first.seq !== after + 1 && !isRestart);
}

function checkAnswer(request: PullRequest, { person, crawls }: ReceivedPullResponse): void {
  const { crawls: asked } = request;
  const isForRequest =
    crawls.length === asked.length &&
    crawls.every(({ crawlId }, i) => crawlId === asked[i]!.crawlId);
  // The crawls are read only when they are the ones asked for.
  const isBroken = () =>
    isBrokenPage(person, request.person.after) ||
    crawls.some((crawl, i) => crawl.status === 'ok' && isBrokenPage(crawl, asked[i]!.after));
  if (!isForRequest || isBroken()) throw new ApiResponseError(200, null);
}

// Returns the crawls that were read to their end, and those that were removed.
async function writeAnswer(
  tx: Queries,
  request: PullRequest,
  { person, crawls }: ReceivedPullResponse,
): Promise<{ read: string[]; removed: string[] }> {
  const removed: string[] = [];
  for (const change of person.changes) {
    await writePersonChange(tx, change);
    if ('gone' in change && change.kind === 'crawl') removed.push(change.id);
  }
  await writePosition(tx, PERSON_FEED, person.position);

  const read: string[] = [];
  for (const [i, crawl] of crawls.entries()) {
    if (crawl.status === 'unavailable') {
      await removeCrawl(tx, crawl.crawlId);
      continue;
    }
    // The person's page may have removed the crawl, and even named it again at 0. This page then
    // follows on rows that are gone: the crawl is asked for again, if it still has a position.
    if ((await positionOf(tx, crawl.crawlId)) !== request.crawls[i]!.after) continue;
    const isGone = await writeCrawlPage(tx, crawl);
    if (!crawl.more && !isGone) read.push(crawl.crawlId);
  }
  return { read, removed };
}

async function writePersonChange(tx: Queries, change: ReceivedPersonChange): Promise<void> {
  if ('skipped' in change) return;
  if ('gone' in change) {
    if (change.kind === 'crawl') await removeCrawl(tx, change.id);
    else if (change.kind === 'join-request') {
      await tx.run('DELETE FROM my_join_request WHERE id = ?', [change.id]);
    }
  } else if (change.kind === 'join-request') {
    await writeMyJoinRequest(tx, change.record);
  } else if (change.kind === 'profile') {
    await writeServerName(tx, change.record.name);
  } else if (change.kind === 'removal') {
    // The person was removed from a crawl. The crawl's rows went with the gone just before this;
    // the notice itself is not kept yet.
  } else {
    await writeCrawl(tx, change.record);
    await tx.run(
      'INSERT INTO feed_positions (feed, position) VALUES (?, 0) ON CONFLICT (feed) DO NOTHING',
      [change.record.id],
    );
  }
}

// Returns whether the page removed the crawl.
async function writeCrawlPage(
  tx: Queries,
  { crawlId, changes, position }: OkCrawl,
): Promise<boolean> {
  for (const change of changes) {
    if ('gone' in change && change.kind === 'crawl') {
      // The end of the feed: no position is left behind.
      await removeCrawl(tx, crawlId);
      return true;
    }
    await writeCrawlChange(tx, crawlId, change);
  }
  await writePosition(tx, crawlId, position);
  return false;
}

async function writeCrawlChange(
  tx: Queries,
  crawlId: string,
  change: ReceivedCrawlChange,
): Promise<void> {
  if ('skipped' in change) return;
  if ('gone' in change) {
    // A request that was answered or cancelled, or whose crawl ended.
    if (change.kind === 'join-request') {
      await tx.run('DELETE FROM crawl_join_requests WHERE crawl_id = ? AND id = ?', [
        crawlId,
        change.id,
      ]);
      return;
    }
    await tx.run('DELETE FROM crawl_members WHERE crawl_id = ? AND person_id = ?', [
      crawlId,
      change.id,
    ]);
  } else if (change.kind === 'join-request') {
    await writeJoinRequest(tx, crawlId, change.record);
  } else if (change.kind === 'crawl') {
    await writeCrawl(tx, change.record);
  } else if (change.kind === 'member') {
    await writeMember(tx, change.record);
    await keepWaitingNameOnMyMemberRows(tx);
  } else {
    await writeDetails(tx, change.record);
  }
}

// The two below replace the whole row, so it is no longer one that waits for the server.

async function writeCrawl(tx: Queries, { id, name, startedAt, endedAt }: CrawlRecord) {
  // An end the device already has stays. "End the crawl" writes it from its own answer, outside
  // the cycle, and a page the server built just before the end may be written after it. A crawl
  // never starts again, so an older record must not say it is on.
  await tx.run(
    `REPLACE INTO crawls (id, name, started_at, ended_at)
     VALUES (?, ?, ?, COALESCE(?, (SELECT ended_at FROM crawls WHERE id = ?)))`,
    [id, name, startedAt, endedAt, id],
  );
}

async function writeMember(tx: Queries, record: MemberRecord) {
  const { crawlId, personId, name, isAdmin, joinedAt } = record;
  await tx.run(
    `REPLACE INTO crawl_members (crawl_id, person_id, name, is_admin, joined_at)
     VALUES (?, ?, ?, ?, ?)`,
    [crawlId, personId, name, isAdmin ? 1 : 0, joinedAt],
  );
}

// Never gone by itself: the end writes it again with no code, and it goes with its crawl.
async function writeDetails(tx: Queries, record: CrawlDetailsRecord) {
  const { crawlId, inviteCode, letsIn, startedByName } = record;
  await tx.run(
    `REPLACE INTO crawl_details (crawl_id, invite_code, lets_in, started_by_name)
     VALUES (?, ?, ?, ?)`,
    [crawlId, inviteCode, letsIn, startedByName],
  );
}

// Someone's request to join this crawl, while it waits. Written again when its person changes
// their name. The row is the page's crawl's, whatever the record names.
async function writeJoinRequest(tx: Queries, crawlId: string, record: CrawlJoinRequestRecord) {
  const { id, name, askedAt, removedEarlier } = record;
  await tx.run(
    `REPLACE INTO crawl_join_requests (id, crawl_id, name, asked_at, removed_earlier)
     VALUES (?, ?, ?, ?, ?)`,
    [id, crawlId, name, askedAt, removedEarlier ? 1 : 0],
  );
}

// The person's own request to join. There is one row at most: a person waits in one crawl at a
// time, and a newer request's record replaces whatever an older one left (its last record,
// `let-in` or `ended`, is never followed by a gone).
async function writeMyJoinRequest(tx: Queries, record: MyJoinRequestRecord) {
  await tx.run('DELETE FROM my_join_request WHERE id <> ?', [record.id]);
  await tx.run(
    `REPLACE INTO my_join_request
       (id, crawl_id, code, crawl_name, crawl_started_at, started_by_name, member_count,
        answered_by, status, asked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      record.id,
      record.crawlId,
      record.code,
      record.crawlName,
      record.crawlStartedAt,
      record.startedByName,
      record.memberCount,
      record.answeredBy,
      record.status,
      record.askedAt,
    ],
  );
}

async function removeCrawl(tx: Queries, crawlId: string): Promise<void> {
  await tx.run('DELETE FROM crawl_join_requests WHERE crawl_id = ?', [crawlId]);
  await tx.run('DELETE FROM crawl_details WHERE crawl_id = ?', [crawlId]);
  await tx.run('DELETE FROM crawl_members WHERE crawl_id = ?', [crawlId]);
  await tx.run('DELETE FROM crawls WHERE id = ?', [crawlId]);
  await tx.run('DELETE FROM feed_positions WHERE feed = ?', [crawlId]);
}

async function positionOf(db: Queries, feed: string): Promise<number | null> {
  const row = await db.get<{ position: number }>(
    'SELECT position FROM feed_positions WHERE feed = ?',
    [feed],
  );
  return row && row.position;
}

// The next pull reads the person's feed from its first change. The crawls keep their positions.
export async function restartPersonFeed(tx: Queries): Promise<void> {
  await tx.run('DELETE FROM feed_positions WHERE feed = ?', [PERSON_FEED]);
}

// Also when it is lower than the stored one: the server started its feed again.
async function writePosition(tx: Queries, feed: string, position: number): Promise<void> {
  await tx.run('REPLACE INTO feed_positions (feed, position) VALUES (?, ?)', [feed, position]);
}
