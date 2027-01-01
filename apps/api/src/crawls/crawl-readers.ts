import type { EntityManager } from 'typeorm';

/**
 * How far a person may read a crawl's feed: all of it, or up to a number. And which of its
 * requests to join are theirs to have: the ones that wait now and that they may answer now, each
 * with the number of its newest record in the feed.
 */
export type FeedAccess = { upTo?: number; mayAnswer: ReadonlyMap<string, number> };

/** A stored change of a crawl's feed. */
type StoredChange = { seq: number; kind: string; recordId: string; record: unknown };

/**
 * Whether this change of the crawl's feed is the reader's to have. A request to join is only
 * for whoever may answer it: its record (the name of the person who asked, and whether they were
 * removed earlier) reaches a reader only while the request waits and the reader may answer it,
 * by the rule the answer call keeps. That is decided now, at every read, never by what was true
 * when the change was written: so a request that was answered, cancelled or ended is in nobody's
 * answer any more, from any position, and neither is one the reader may no longer answer.
 *
 * Of a request that is theirs, only the newest record is: an older one has an older name, and
 * the ID alone does not say whose request a record was (the ID is made by the device that asks,
 * so someone could ask with the ID of a request that is gone to have its old records sent).
 * A device that reads on misses nothing by it: the newest record is further on than any other.
 *
 * A hidden change keeps its number (the caller sends that alone), so a reader's numbers have no
 * gap. The gone of a request is never hidden: it holds an ID and no more, and a device that has
 * the request needs it. So whoever gains the right to answer must be given the waiting requests
 * again, further on in the feed, and whoever loses it a gone (`JoinRequests.showAgain`).
 */
export function isForReader(change: StoredChange, access: FeedAccess): boolean {
  if (change.kind !== 'join-request' || change.record === null) return true;
  return access.mayAnswer.get(change.recordId) === change.seq;
}

/**
 * Which of these crawls' feeds the person may read, and how far. A crawl that is not in the answer
 * is not theirs to read at all, and must look exactly like one that does not exist.
 *
 * - A member reads all of it.
 * - Someone who left reads up to the feed's number at the moment they left, and all of it once
 *   the crawl has ended. So while the crawl is on they get nothing that happened after they went.
 * - Someone who was removed, someone who waits to be let in and everyone else read nothing.
 *
 * `mayAnswer` has the requests that wait in a crawl that is on and that the person, a member of
 * it, may answer: every one for an admin; for anyone else those of a crawl that lets its members
 * answer, without the requests of people who were removed from it earlier. Nobody else may
 * answer anything: not someone who left, and nobody once the crawl has ended.
 *
 * Runs in the pull's one snapshot, so what it answers and what is then read belong together.
 */
export async function readableCrawls(
  tx: EntityManager,
  personId: string,
  crawlIds: string[],
): Promise<Map<string, FeedAccess>> {
  const readable = new Map<string, FeedAccess>();
  if (crawlIds.length === 0) return readable;
  const rows: { crawl_id: string; up_to: string | null }[] = await tx.query(
    `SELECT m.crawl_id, NULL::bigint AS up_to
     FROM crawl_members m
     WHERE m.person_id = $1 AND m.crawl_id = ANY($2::uuid[])
     UNION ALL
     SELECT p.crawl_id, CASE WHEN c.ended_at IS NULL THEN p.feed_seq_at END AS up_to
     FROM crawl_past_members p JOIN crawls c ON c.id = p.crawl_id
     WHERE p.person_id = $1 AND p.crawl_id = ANY($2::uuid[]) AND p.how = 'left'`,
    [personId, crawlIds],
  );
  const requests: { crawl_id: string; id: string; last_seq: string | null }[] = await tx.query(
    `SELECT r.crawl_id, r.id,
            (SELECT max(ch.seq) FROM crawl_changes ch
             WHERE ch.crawl_id = r.crawl_id AND ch.kind = 'join-request'
               AND ch.record_id = r.id AND ch.record IS NOT NULL) AS last_seq
     FROM join_requests r
       JOIN crawls c ON c.id = r.crawl_id
       JOIN crawl_members m ON m.crawl_id = r.crawl_id AND m.person_id = $1
     WHERE r.crawl_id = ANY($2::uuid[]) AND r.status = 'waiting' AND c.ended_at IS NULL
       AND (m.is_admin
            OR (c.lets_in = 'members'
                AND NOT EXISTS (SELECT 1 FROM crawl_past_members p
                                WHERE p.crawl_id = r.crawl_id AND p.person_id = r.person_id
                                  AND p.how = 'removed')))`,
    [personId, crawlIds],
  );
  const mayAnswer = new Map<string, Map<string, number>>();
  for (const { crawl_id, id, last_seq } of requests) {
    if (last_seq === null) continue;
    if (!mayAnswer.has(crawl_id)) mayAnswer.set(crawl_id, new Map());
    mayAnswer.get(crawl_id)!.set(id, Number(last_seq));
  }
  const none: ReadonlyMap<string, number> = new Map();
  for (const row of rows) {
    // A member's row wins: should a row of an earlier leaving ever stand beside it (an older API
    // that let them back in without removing it), a member still reads everything.
    if (row.up_to === null) {
      readable.set(row.crawl_id, { mayAnswer: mayAnswer.get(row.crawl_id) ?? none });
    } else if (!readable.has(row.crawl_id)) {
      readable.set(row.crawl_id, { upTo: Number(row.up_to), mayAnswer: none });
    }
  }
  return readable;
}
