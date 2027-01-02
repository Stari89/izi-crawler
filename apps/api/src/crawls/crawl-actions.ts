import { CLOCK_TOLERANCE_SECONDS, type RefusalCode } from '@izi-crawler/shared';
import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

/** The crawl an action may be written to, and the time it counts as having happened. */
export type MayAct =
  | { ok: true; crawlId: string; happenedAt: Date }
  | { ok: false; code: Extract<RefusalCode, 'not_in_crawl' | 'crawl_ended'> };

type Row = {
  id: string;
  started_at: Date;
  ended_at: Date | null;
  is_member: boolean;
  left_at: Date | null;
};

const TOLERANCE_MS = CLOCK_TOLERANCE_SECONDS * 1000;

/**
 * The first question of every outbox action that belongs to a crawl (a check-in; a message
 * later): may this person act in this crawl, at the time the action happened?
 *
 * It runs in the push's transaction, which holds the person's row, so the person's ties to
 * crawls do not change, and which has locked the crawl when the person is a member of it or left
 * it (`CrawlLocks.lockCrawlsOfPush`), so its end does not change either.
 */
@Injectable()
export class CrawlActions {
  /**
   * **Who.** A member may. Someone who left may, for what they did before they left: it is
   * accepted when it arrives. Nobody else: a stranger, someone who waits to be let in or was
   * declined, someone who was removed, and a crawl that does not exist are all refused
   * `not_in_crawl`, by the one statement that finds no row for any of them. Nothing of the crawl
   * is read before that, so the refusal says nothing of it: not that it exists, not whether it
   * is on. A removed person's action is refused whenever it was made: it is not to be sent at
   * all, and their device drops it with the crawl.
   *
   * **When.** `happenedAt` is the action's time by the server's clock (never after its now).
   * - After the person left: refused `not_in_crawl`. They get that answer and never
   *   `crawl_ended`, so it tells them nothing that happened since they went.
   * - After the crawl's end: refused `crawl_ended`, which only a member is told.
   * - Within `CLOCK_TOLERANCE_SECONDS` after either moment the time is set to that moment
   *   instead: the clock correction leaves a clock alone that is less than that off, so something
   *   done seconds before an end could otherwise be refused for the clock alone.
   * - Before the crawl's start: set to the start.
   *
   * The crawl's ID in the answer is the row's own spelling, for whatever is written next.
   */
  async mayActAt(
    tx: EntityManager,
    personId: string,
    crawlId: string,
    happenedAt: Date,
  ): Promise<MayAct> {
    const rows: Row[] = await tx.query(
      `SELECT c.id, c.started_at, c.ended_at, m.person_id IS NOT NULL AS is_member,
              p.at AS left_at
       FROM crawls c
         LEFT JOIN crawl_members m ON m.crawl_id = c.id AND m.person_id = $2
         LEFT JOIN crawl_past_members p
           ON p.crawl_id = c.id AND p.person_id = $2 AND p.how = 'left'
       WHERE c.id = $1 AND (m.person_id IS NOT NULL OR p.person_id IS NOT NULL)`,
      [crawlId, personId],
    );
    const row = rows[0];
    if (!row) return { ok: false, code: 'not_in_crawl' };

    let at = happenedAt.getTime();
    // A member's row wins over a row of an earlier leaving beside it (an older API left those).
    if (!row.is_member && row.left_at) {
      const left = row.left_at.getTime();
      if (at > left + TOLERANCE_MS) return { ok: false, code: 'not_in_crawl' };
      at = Math.min(at, left);
    }
    if (row.ended_at) {
      const ended = row.ended_at.getTime();
      if (at > ended + TOLERANCE_MS) return { ok: false, code: 'crawl_ended' };
      at = Math.min(at, ended);
    }
    at = Math.max(at, row.started_at.getTime());
    return { ok: true, crawlId: row.id, happenedAt: new Date(at) };
  }
}
