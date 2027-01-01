import type { EntityManager } from 'typeorm';

/** How far a person may read a crawl's feed: all of it, or up to a number. */
export type FeedAccess = { upTo?: number };

/**
 * Which of these crawls' feeds the person may read, and how far. A crawl that is not in the answer
 * is not theirs to read at all, and must look exactly like one that does not exist.
 *
 * - A member reads all of it.
 * - Someone who left reads up to the feed's number at the moment they left, and all of it once
 *   the crawl has ended. So while the crawl is on they get nothing that happened after they went.
 * - Someone who was removed, someone who waits to be let in and everyone else read nothing.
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
  for (const row of rows) {
    // A member's row wins: should a row of an earlier leaving ever stand beside it (an older API
    // that let them back in without removing it), a member still reads everything.
    if (row.up_to === null) readable.set(row.crawl_id, {});
    else if (!readable.has(row.crawl_id)) readable.set(row.crawl_id, { upTo: Number(row.up_to) });
  }
  return readable;
}
