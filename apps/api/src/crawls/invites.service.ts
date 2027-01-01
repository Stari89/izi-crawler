import {
  INVITE_MISSES_MAX,
  INVITE_MISS_WINDOW_SECONDS,
  type LookUpInviteResponse,
} from '@izi-crawler/shared';
import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { apiError } from '../common/api-error.js';
import { Clock } from '../common/clock.js';
import type { Identity } from '../identity/token.service.js';

/** A crawl that is on, as its invite code finds it. */
export type InvitedCrawl = {
  id: string;
  name: string | null;
  startedAt: Date;
  /**
   * The starter's name as the crawl keeps it (the one they had when they went, if they have);
   * null when they have none or have deleted their data.
   */
  startedByName: string | null;
  memberCount: number;
  /**
   * Set for someone who was removed from the crawl and has not been let back in: the try that was
   * counted for this look is still counted, and `giveBackTry` takes it off.
   */
  removedTry: Date | null;
};

type InvitedCrawlRow = {
  id: string;
  name: string | null;
  started_at: Date;
  started_by_name: string | null;
  member_count: number;
  removed: boolean;
};

export const inviteNotFound = () =>
  apiError(404, 'invite_not_found', 'No crawl has this code. It may have ended');

/** The postgres driver answers an UPDATE as [rows, affectedCount]. */
function returned<Row>(result: unknown): Row[] {
  return (Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result) as Row[];
}

/**
 * Finding a crawl by its invite code, and the limit on wrong codes that goes with it. A code lets
 * nobody in: a right one shows the crawl's name, its starter's name and its member count.
 */
@Injectable()
export class InvitesService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  /**
   * What someone with a code sees of the crawl. Its ID is not part of it.
   *
   * Someone who was removed from the crawl, and has not been let back in, sees nothing: they are
   * answered exactly as for a code no crawl has, and the try is counted as a wrong one too, so
   * that the limit does not tell the two apart either. (Someone who left sees it like anyone.)
   */
  async lookUp(identity: Identity, code: string): Promise<LookUpInviteResponse> {
    const crawl = await this.findByCode(identity, code, { removed: 'as-wrong-code' });
    return {
      crawl: {
        name: crawl.name,
        startedAt: crawl.startedAt.toISOString(),
        startedByName: crawl.startedByName,
        memberCount: crawl.memberCount,
      },
    };
  }

  /**
   * The crawl that is on and has this code, under the limit on wrong codes: a device may try
   * `INVITE_MISSES_MAX` wrong codes in `INVITE_MISS_WINDOW_SECONDS`, and is then answered 429
   * `too_many_tries`, whatever the code, until the window has passed. The window starts with the
   * first wrong code and does not move. A wrong code is 404 `invite_not_found`; a right one is not
   * counted. Every call that takes a code goes through here, so they share the one count.
   *
   * Two things this accepts. The window is fixed, so ten wrong codes at its end and ten more at
   * the start of the next can follow each other closely; over time it is still ten per window.
   * And a try holds its place in the count until its answer is known, so of several tries sent at
   * the same moment some can be answered 429 though their code is right: a device has no reason
   * to send more than one at a time.
   *
   * `removed` says what someone who was removed from the crawl gets: the crawl, for asking to
   * join again (their request then says "removed earlier", and an admin answers it), or the 404
   * of a wrong code, counted as one, for the look-up. When they get the crawl, their try stays
   * counted (`removedTry`): the caller gives it back only once a request of theirs waits, so that
   * an ask that leaves no request is a wrong code to them in the count as well.
   *
   * Call it outside any transaction. The try is counted first, in a statement of its own that is
   * committed at once and refuses at the limit, and given back when the code was right. Counting
   * only after a miss would let any number of requests sent at the same moment pass the check
   * before one of them was counted; and a count inside a transaction that then answers 404 would
   * be rolled back with it.
   */
  async findByCode(
    identity: Identity,
    code: string,
    opts: { removed: 'found' | 'as-wrong-code' },
  ): Promise<InvitedCrawl> {
    const windowAt = await this.countTry(identity.deviceId);
    let rows: InvitedCrawlRow[];
    try {
      rows = await this.ds.query(
        `SELECT c.id, c.name, c.started_at, c.started_by_name,
                (SELECT count(*)::int FROM crawl_members m WHERE m.crawl_id = c.id) AS member_count,
                EXISTS (SELECT 1 FROM crawl_past_members g
                        WHERE g.crawl_id = c.id AND g.person_id = $2
                          AND g.how = 'removed') AS removed
         FROM crawls c
         WHERE c.invite_code = $1 AND c.ended_at IS NULL`,
        [code, identity.personId],
      );
    } catch (error) {
      // The look itself failed: nobody knows whether the code was wrong, so it is no miss.
      await this.giveBack(identity.deviceId, windowAt).catch(() => undefined);
      throw error;
    }
    const row = rows[0];
    if (!row || (row.removed && opts.removed === 'as-wrong-code')) {
      throw inviteNotFound();
    }
    // A give-back that fails leaves the try counted; the right answer is still given.
    if (!row.removed) await this.giveBack(identity.deviceId, windowAt).catch(() => undefined);
    return {
      id: row.id,
      name: row.name,
      startedAt: row.started_at,
      startedByName: row.started_by_name,
      memberCount: row.member_count,
      removedTry: row.removed ? windowAt : null,
    };
  }

  /** Takes the try off that `findByCode` left counted for someone who was removed. */
  async giveBackTry(identity: Identity, crawl: InvitedCrawl): Promise<void> {
    if (crawl.removedTry === null) return;
    await this.giveBack(identity.deviceId, crawl.removedTry).catch(() => undefined);
  }

  /**
   * Counts one try, unless the device is at the limit in a window that has not passed: then 429.
   * One statement, so tries at the same moment are counted one after another. Answers with the
   * start of the window the try was counted in.
   */
  private async countTry(deviceId: string): Promise<Date> {
    const now = this.clock.now();
    const windowsAfter = new Date(now.getTime() - INVITE_MISS_WINDOW_SECONDS * 1000);
    const counted = returned<{ invite_miss_window_at: Date }>(
      await this.ds.query(
        `UPDATE devices SET
           invite_misses = CASE
             WHEN invite_miss_window_at IS NOT NULL AND invite_miss_window_at > $2
             THEN invite_misses + 1 ELSE 1 END,
           invite_miss_window_at = CASE
             WHEN invite_miss_window_at IS NOT NULL AND invite_miss_window_at > $2
             THEN invite_miss_window_at ELSE $3 END
         WHERE id = $1
           AND NOT (invite_miss_window_at IS NOT NULL AND invite_miss_window_at > $2
                    AND invite_misses >= $4)
         RETURNING invite_miss_window_at`,
        [deviceId, windowsAfter, now, INVITE_MISSES_MAX],
      ),
    );
    if (counted[0]) return counted[0].invite_miss_window_at;
    // No row was written: the device is at the limit, or it was deleted after the guard saw it.
    const exists: unknown[] = await this.ds.query('SELECT 1 FROM devices WHERE id = $1', [
      deviceId,
    ]);
    if (exists.length === 0) throw apiError(401, 'token_invalid', 'The access token is not valid');
    throw apiError(429, 'too_many_tries', 'Too many wrong codes. Try again in a few minutes');
  }

  /**
   * The code was right: the try counted for it is taken off, if its window is still the one. A
   * window left with no try in it is no window: the next one starts with the first wrong code,
   * not with a right one that came before it (when the two were not sent at the same moment).
   */
  private async giveBack(deviceId: string, windowAt: Date): Promise<void> {
    await this.ds.query(
      `UPDATE devices SET
         invite_misses = invite_misses - 1,
         invite_miss_window_at = CASE WHEN invite_misses > 1 THEN invite_miss_window_at END
       WHERE id = $1 AND invite_miss_window_at = $2 AND invite_misses > 0`,
      [deviceId, windowAt],
    );
  }
}
