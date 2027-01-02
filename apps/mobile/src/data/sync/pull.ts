import {
  type CheckInRecord,
  type CrawlDetailsRecord,
  FEED_PAGE_SIZE,
  type CrawlJoinRequestRecord,
  type CrawlRecord,
  type MemberRecord,
  type MyCrawlRecord,
  type MyJoinRequestRecord,
  type PlaceRecord,
  PULL_MAX_CRAWLS,
  type PullRequest,
  type ReceivedCrawlChange,
  type ReceivedCrawlFeedResult,
  type ReceivedPersonChange,
  type ReceivedPullResponse,
  type RemovalRecord,
} from '@izi-crawler/shared';

import type { Database, Queries } from '../db/types';
import { keepWaitingNameOnMyMemberRows, writeServerName } from '../me';
import { ApiResponseError, type SyncApi } from './api';
import type { Session } from './session';

// 'live': only the feeds of crawls that are on and that the person has not left, for the poll
// that runs every few seconds while a crawl's screen is open. A full pull asks every crawl the
// device holds, ended ones and those the person left too.
export type PullScope = 'all' | 'live';
type Deps = { database: Database; api: SyncApi; session: Session; scope?: PullScope };
type OkCrawl = Extract<ReceivedCrawlFeedResult, { status: 'ok' }>;
type PersonPage = ReceivedPullResponse['person'];

// The row of the person's feed. Every other row is a crawl's, named by its ID.
const PERSON_FEED = 'person';
const MAX_REQUESTS = 1000;
// How many changes of crawls' feeds are kept aside at a time, over all crawls: see below.
export const HELD_CHANGES_MAX = 5 * FEED_PAGE_SIZE;

// The pages of one crawl's feed that are kept aside, as one, where the next one starts, and the
// stored position the read began from (0, or a higher one when the server started the feed again):
// it stays the stored one until the pages are written.
type HeldCrawl = { changes: OkCrawl['changes']; position: number; stored: number };
type HeldCrawls = ReadonlyMap<string, HeldCrawl>;

// Reads the person's feed and the feed of every crawl it names to their ends. Each answer is
// written in one transaction with its positions, so an error loses nothing: the next pull goes on
// from the last answer written. A change this version of the app cannot read is skipped, and its
// number still counts.
//
// One read is not written answer by answer: the person's feed from its first change, when it has
// more than one page. That read goes over rows that are there (after an update, which sets every
// position to 0), and its older records say what was true once: "in this crawl" of a crawl the
// person has since left, or was removed from. Written alone, a first page would make the crawl
// count as on, or bring it back, until the page with the newer record arrived, and for as long as
// the pull failed in between. So the pages are kept aside, in memory, and written together with
// the last one, in one transaction: the tables go from what they were to what the whole feed
// says, and a pull that fails on the way has written nothing of it. No request is made inside
// that transaction. While pages are kept aside no crawl is asked for.
//
// A crawl's own feed read from its first change is kept aside the same way, each crawl by
// itself: its older records would show a member with a role they no longer have, or a request
// that was answered, until the page with the newer record arrived. Its pages are written together
// with its last one, in that answer's transaction. Unlike the person's, this is bounded, because
// a crawl's feed can be long: at most HELD_CHANGES_MAX changes are kept aside at a time, over all
// crawls. A page there is no room for is written with the ones kept before it, and that crawl
// goes on page by page, so a long feed still gets somewhere on a connection that keeps failing.
// Nothing here guards against two calls at the same time: the caller runs one at a time.
export async function pullFeeds({ database, api, session, scope = 'all' }: Deps): Promise<void> {
  // The crawls read to their end in this pull.
  const done = new Set<string>();
  // The crawls this pull has asked for, and those the person's feed named in it. A 'live' pull
  // reads each of them to its end, also one that ended on the way, and one the person left
  // earlier that ended just now: what is left of its feed would otherwise wait for a full cycle.
  const begun = new Set<string>();
  // The pages of the person's feed that are kept aside, as one, if any are.
  let held: PersonPage | null = null;
  let heldCrawls: HeldCrawls = new Map();
  for (let count = 0; count < MAX_REQUESTS; count++) {
    const request: PullRequest = await nextRequest(database, done, begun, scope, held, heldCrawls);
    for (const { crawlId } of request.crawls) begun.add(crawlId);
    const response = await session.withToken((accessToken) => api.pull(accessToken, request));
    checkAnswer(request, response);
    const page = response.person;
    // The server started its feed again while pages were kept aside: they are of a feed that is
    // no more, and the read starts over with this page.
    // A page of a feed that started again begins at 1, or, with nothing on it, ends below the
    // position asked from.
    const isRestart =
      request.person.after > 0 &&
      (page.changes[0]?.seq === 1 || page.position < request.person.after);
    const earlier = held !== null && !isRestart ? held.changes : [];
    const whole: PersonPage = { ...page, changes: [...earlier, ...page.changes] };
    const isFromStart: boolean = held !== null || isRestart || request.person.after === 0;
    const isKeptAside: boolean = isFromStart && page.more;
    held = isKeptAside ? whole : null;
    const { read, removed, named, kept } = await database.transaction((tx) =>
      writeAnswer(tx, request, response.crawls, isKeptAside ? null : whole, heldCrawls),
    );
    heldCrawls = kept;
    // First the named and the removed ones. A crawl that was read to its end earlier in this pull
    // and is named now has news (it ended after the person left, or they were let back in), and
    // one that was removed and named again starts over: both have to be read again. One that is
    // named and read in the same answer is done, since the server answers from one moment.
    for (const crawlId of named) {
      begun.add(crawlId);
      done.delete(crawlId);
    }
    for (const crawlId of removed) done.delete(crawlId);
    for (const crawlId of read) done.add(crawlId);
    if (!page.more && (await crawlsToAsk(database, done, begun, scope)).length === 0) return;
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
            feed IN (SELECT id FROM crawls WHERE ended_at IS NULL AND left_at IS NULL) AS is_on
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
  held: PersonPage | null,
  heldCrawls: HeldCrawls,
): Promise<PullRequest> {
  // The next page of a read that is kept aside: the stored position has not moved.
  if (held !== null) return { person: { after: held.position }, crawls: [] };
  const after = (await positionOf(db, PERSON_FEED)) ?? 0;
  const crawls = (await crawlsToAsk(db, done, begun, scope)).slice(0, PULL_MAX_CRAWLS);
  return {
    person: { after },
    // The same for a crawl.
    crawls: crawls.map((crawl) => ({
      crawlId: crawl.crawlId,
      after: heldCrawls.get(crawl.crawlId)?.position ?? crawl.after,
    })),
  };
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

// `person` is null when the answer's page of the person's feed is kept aside: then only the
// crawls' pages are written. `held` has the crawls' pages kept aside before this answer. Returns
// the crawls that were read to their end, those that were removed, those the person's page had a
// record of, and the crawls' pages that are kept aside now.
async function writeAnswer(
  tx: Queries,
  request: PullRequest,
  crawls: ReceivedPullResponse['crawls'],
  person: PersonPage | null,
  held: HeldCrawls,
): Promise<{ read: string[]; removed: string[]; named: string[]; kept: HeldCrawls }> {
  const removed: string[] = [];
  const named: string[] = [];
  for (const change of person?.changes ?? []) {
    await writePersonChange(tx, change);
    if ('skipped' in change || change.kind !== 'crawl') continue;
    if ('gone' in change) removed.push(change.id);
    else named.push(change.record.id);
  }
  if (person !== null) await writePosition(tx, PERSON_FEED, person.position);
  // Now that the page is written whole: a crawl it took away and did not bring back is gone,
  // and what waited to be sent into it goes with it. Not at the gone itself: a feed that is read
  // again from its start tells of a removal the person was let back in after.
  for (const crawlId of removed) {
    if (!(await hasCrawl(tx, crawlId))) await dropUnsent(tx, crawlId);
  }

  const read: string[] = [];
  const kept = new Map(held);
  const heldCount = () => [...kept.values()].reduce((sum, { changes }) => sum + changes.length, 0);
  for (const [i, crawl] of crawls.entries()) {
    const before = kept.get(crawl.crawlId);
    const asked = request.crawls[i]!.after;
    kept.delete(crawl.crawlId);
    if (crawl.status === 'unavailable') {
      await removeCrawl(tx, crawl.crawlId);
      await dropUnsent(tx, crawl.crawlId);
      continue;
    }
    // The person's page may have removed the crawl, and even named it again at 0. This page then
    // follows on rows that are gone: the crawl is asked for again, if it still has a position.
    // A crawl with pages kept aside was asked from their end, and its stored position is the one
    // their read began from. Named again at 0 after a read that began at 0, its pages are still
    // the start of its feed, and the read goes on.
    const stored = before ? before.stored : asked;
    if ((await positionOf(tx, crawl.crawlId)) !== stored) continue;
    // As for the person's feed: a feed that started again drops the pages kept aside.
    const isRestart = asked > 0 && (crawl.changes[0]?.seq === 1 || crawl.position < asked);
    const earlier = before && !isRestart ? before.changes : [];
    const whole: OkCrawl = { ...crawl, changes: [...earlier, ...crawl.changes] };
    const isFromStart = before !== undefined || isRestart || asked === 0;
    if (isFromStart && crawl.more && heldCount() + whole.changes.length <= HELD_CHANGES_MAX) {
      kept.set(crawl.crawlId, { changes: whole.changes, position: crawl.position, stored });
      continue;
    }
    const isGone = await writeCrawlPage(tx, whole);
    if (!crawl.more && !isGone) read.push(crawl.crawlId);
  }
  // A crawl the person's page took away is not asked for again: its pages would stay, and count.
  for (const crawlId of removed) {
    if ((await positionOf(tx, crawlId)) === null) kept.delete(crawlId);
  }
  return { read, removed, named, kept };
}

async function writePersonChange(tx: Queries, change: ReceivedPersonChange): Promise<void> {
  if ('skipped' in change) return;
  if ('gone' in change) {
    if (change.kind === 'crawl') {
      await removeCrawl(tx, change.id);
      // The request that let the person into it says what the crawl was and holds its code. Its
      // last record is never followed by a gone, so it goes here. A request made since waits.
      await tx.run("DELETE FROM my_join_request WHERE crawl_id = ? AND status = 'let-in'", [
        change.id,
      ]);
    } else if (change.kind === 'join-request') {
      await tx.run('DELETE FROM my_join_request WHERE id = ?', [change.id]);
    }
  } else if (change.kind === 'join-request') {
    await writeMyJoinRequest(tx, change.record);
  } else if (change.kind === 'profile') {
    await writeServerName(tx, change.record.name);
  } else if (change.kind === 'removal') {
    await writeRemovalNotice(tx, change.record);
  } else {
    await writeMyCrawl(tx, change.record);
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
      await dropUnsent(tx, crawlId);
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
    // A check-in that was undone. The row is the page's crawl's.
    if (change.kind === 'check-in') {
      await tx.run('DELETE FROM check_ins WHERE crawl_id = ? AND id = ?', [crawlId, change.id]);
      return;
    }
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
  } else if (change.kind === 'place') {
    await writePlace(tx, crawlId, change.record);
  } else if (change.kind === 'check-in') {
    await writeCheckIn(tx, crawlId, change.record);
  } else if (change.kind === 'crawl') {
    await writeCrawl(tx, change.record);
  } else if (change.kind === 'member') {
    await writeMember(tx, change.record);
    await keepWaitingNameOnMyMemberRows(tx);
  } else {
    await writeDetails(tx, change.record);
  }
}

// A crawl has a record in two feeds, and each writes its own part of the row. Either one says
// that the server has the crawl, so the row is no longer one that waits for the server.
//
// An end the device already has stays, in both. "End the crawl" writes it from its own answer,
// outside the cycle, and a page the server built just before the end may be written after it. A
// crawl never starts again, so an older record must not say it is on.

// The crawl's own feed: the name, the start and the end. When the person left is not its to say:
// someone who left reads this feed again, up to the moment they went and all of it after the
// end, and must stay someone who left.
async function writeCrawl(tx: Queries, { id, name, startedAt, endedAt }: CrawlRecord) {
  await tx.run(
    `INSERT INTO crawls (id, name, started_at, ended_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET
       name = excluded.name,
       started_at = excluded.started_at,
       ended_at = COALESCE(excluded.ended_at, crawls.ended_at),
       pending_action_id = NULL`,
    [id, name, startedAt, endedAt],
  );
}

// The person's own feed: that the crawl is theirs, when they left it (null again once they are
// let back in) and that it ended. On a row that is there it leaves the name alone: the name is
// the crawl's feed's, this record is older, and read again after an update it would put an old
// name back. For someone who left it would even be a name they were never given.
async function writeMyCrawl(tx: Queries, record: MyCrawlRecord) {
  const { id, name, startedAt, endedAt, leftAt } = record;
  await tx.run(
    `INSERT INTO crawls (id, name, started_at, ended_at, left_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET
       ended_at = COALESCE(excluded.ended_at, crawls.ended_at),
       left_at = excluded.left_at,
       pending_action_id = NULL`,
    [id, name, startedAt, endedAt, leftAt],
  );
}

// The person was removed from a crawl. The crawl's rows went with the gone just before this
// record, so the notice is made from the record alone. One row per removal: a feed that is read
// again meets the key and changes nothing, and a notice the person closed stays closed.
async function writeRemovalNotice(tx: Queries, record: RemovalRecord) {
  await tx.run(
    `INSERT OR IGNORE INTO removal_notices (crawl_id, removed_at, crawl_name, crawl_started_at)
     VALUES (?, ?, ?, ?)`,
    [record.crawlId, record.removedAt, record.crawlName, record.crawlStartedAt],
  );
}

// Replaces the whole row, so it is no longer one that waits for the server.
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

// A place of this crawl. The record replaces the whole row, also a row this device made with a
// check-in of its own: the server has the place now, as its first writer made it. A row with the
// same ID that belongs to another crawl is left alone: IDs are made at random, and a server that
// sent one twice must not move a place between crawls.
async function writePlace(tx: Queries, crawlId: string, record: PlaceRecord) {
  const { id, name, lat, lng, source, sourceId, sameAs, sameAsCheckInId } = record;
  if (await tx.get('SELECT 1 FROM crawl_places WHERE id = ? AND crawl_id <> ?', [id, crawlId])) {
    return;
  }
  await tx.run(
    `REPLACE INTO crawl_places
       (id, crawl_id, name, lat, lng, source, source_id, same_as, same_as_check_in_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, crawlId, name, lat, lng, source, sourceId, sameAs, sameAsCheckInId],
  );
}

// A check-in of this crawl, with the time the server gave it. It replaces the whole row, also
// this person's own unsent one of the same ID: it is the same check-in, and it is sent.
async function writeCheckIn(tx: Queries, crawlId: string, record: CheckInRecord) {
  const { id, placeId, personId, name, happenedAt } = record;
  if (await tx.get('SELECT 1 FROM check_ins WHERE id = ? AND crawl_id <> ?', [id, crawlId])) {
    return;
  }
  await tx.run(
    `REPLACE INTO check_ins (id, crawl_id, place_id, person_id, name, happened_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [id, crawlId, placeId, personId, name, happenedAt],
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

// Everything the device holds of the crawl that came from the server. Never a removal notice:
// that is what is left when the crawl is gone. And not what this person made and has not sent:
// `dropUnsent` takes that, once the crawl is known to be gone for good.
async function removeCrawl(tx: Queries, crawlId: string): Promise<void> {
  await tx.run('DELETE FROM crawl_join_requests WHERE crawl_id = ?', [crawlId]);
  await tx.run('DELETE FROM crawl_details WHERE crawl_id = ?', [crawlId]);
  await tx.run('DELETE FROM crawl_members WHERE crawl_id = ?', [crawlId]);
  await tx.run('DELETE FROM check_ins WHERE crawl_id = ? AND pending_action_id IS NULL', [crawlId]);
  await tx.run('DELETE FROM crawl_places WHERE crawl_id = ? AND pending_action_id IS NULL', [
    crawlId,
  ]);
  await tx.run('DELETE FROM crawls WHERE id = ?', [crawlId]);
  await tx.run('DELETE FROM feed_positions WHERE feed = ?', [crawlId]);
}

// The crawl went from the device: the person was removed from it, or the server has it no
// more. What they made for it and did not send goes with it (the spec, "Without a connection",
// rule 9): the outbox entries that belong to the crawl, whatever their state, also one that was
// sent once and is still waiting for its answer, and the rows those entries wrote. This is not
// the person's "Discard", which may not take an entry that is on its way: there is no crawl
// left for the entry to belong to, and the server refuses it anyway.
async function dropUnsent(tx: Queries, crawlId: string): Promise<void> {
  await tx.run('DELETE FROM outbox WHERE crawl_id = ?', [crawlId]);
  await tx.run('DELETE FROM check_ins WHERE crawl_id = ?', [crawlId]);
  await tx.run('DELETE FROM crawl_places WHERE crawl_id = ?', [crawlId]);
}

async function hasCrawl(db: Queries, crawlId: string): Promise<boolean> {
  return (await db.get('SELECT 1 FROM crawls WHERE id = ?', [crawlId])) !== null;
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
