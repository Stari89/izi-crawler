import type { RemovalRecord } from '@izi-crawler/shared';
import { Inject, Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { z } from 'zod';
import { apiError } from '../common/api-error.js';
import { Clock } from '../common/clock.js';
import { FeedService } from '../feeds/feed.service.js';
import { Person } from '../identity/person.entity.js';
import type { Identity } from '../identity/token.service.js';
import { CrawlLocks, crawlEnded, crawlNotFound } from './crawl-locks.js';
import { toMemberRecord } from './crawl-record.js';
import { CrawlMember } from './crawl-member.entity.js';
import { CrawlPastMember } from './crawl-past-member.entity.js';
import { JoinRequests } from './join-requests.js';

const uuidSchema = z.uuid();

/**
 * What an admin does to the crew: removing a member, making a member an admin, and stopping
 * being one. Each is a call on one crawl (`CrawlLocks.inCrawl`) with every check made under the
 * locks, and only for a crawl that is on.
 *
 * A crawl with members always has an admin, and these calls cannot take that away: nothing here
 * touches another admin (an admin is never removed, and no call takes the role from someone
 * else), and the last admin cannot step down. Every change of the role is made with the crawl's
 * row held, so two admins who step down at the same moment are answered one after the other.
 *
 * The checks come in one order: a caller who is not a member gets the 404 of a crawl that does
 * not exist; then the crawl must be on; then what is wrong with the target; then the caller must
 * be an admin. Only after every refusal is a call that would change nothing answered 200, so the
 * calls are safe to send twice and nobody without the right gets a 200 from them.
 */
@Injectable()
export class CrawlAdmins {
  constructor(
    @Inject(CrawlLocks) private readonly locks: CrawlLocks,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(FeedService) private readonly feeds: FeedService,
    @Inject(JoinRequests) private readonly requests: JoinRequests,
  ) {}

  /**
   * Removes a member who is not an admin. From this moment they get nothing more of the crawl:
   * its feed is closed to them (`readableCrawls`), also after it has ended, and the end is not
   * written to them (`CrawlsService.endLocked`). Their own feed says the crawl is gone, and then
   * that they were removed: which crawl, by the name it had, and when. That is all they keep.
   *
   * The server remembers it in `crawl_past_members`: when they ask to join again, the members
   * see "removed earlier" and only an admin may answer (`JoinRequests`).
   *
   * The call writes to the removed person's feed, and its row of `crawl_past_members` has a key
   * to their row, so it holds their row; only an admin's call on a member who can be removed
   * does. A target who is not a member (removed already, or gone by themselves) changes nothing.
   */
  remove(identity: Identity, crawlId: string, targetId: string): Promise<void> {
    const { personId } = identity;
    const readable = uuidSchema.safeParse(targetId).success;
    return this.locks.inCrawl(
      identity,
      crawlId,
      async (tx) => {
        if (!readable) return [];
        const rows: { person_id: string }[] = await tx.query(
          `SELECT t.person_id FROM crawl_members t
           WHERE t.crawl_id = $1 AND t.person_id = $2 AND NOT t.is_admin
             AND EXISTS (SELECT 1 FROM crawl_members c
                         WHERE c.crawl_id = $1 AND c.person_id = $3 AND c.is_admin)`,
          [crawlId, targetId, personId],
        );
        return rows.map((row) => row.person_id);
      },
      async (tx, crawl) => {
        const caller = await tx.findOneBy(CrawlMember, { crawlId, personId });
        if (!caller) throw crawlNotFound();
        if (crawl.endedAt) throw crawlEnded();
        const target = await this.member(tx, crawlId, readable ? targetId : null);
        if (target?.isAdmin) {
          throw apiError(403, 'target_is_admin', 'An admin cannot be removed');
        }
        if (!caller.isAdmin) throw apiError(403, 'not_admin', 'Only an admin can remove a member');
        if (!target) return;

        // From the row, as every ID written below: one typed in capitals is the same person.
        const gone = target.personId;
        const at = this.clock.now();
        await tx.delete(CrawlMember, { crawlId, personId: gone });
        // A row of an earlier going that an older API left beside the member's row is replaced.
        await tx.delete(CrawlPastMember, { crawlId, personId: gone });
        const seq = await this.feeds.appendToCrawl(tx, crawlId, {
          kind: 'member',
          id: gone,
          record: null,
        });
        // Nothing reads a removed person's number: they read nothing of the feed.
        await tx.insert(CrawlPastMember, {
          crawlId,
          personId: gone,
          how: 'removed',
          at,
          feedSeqAt: seq,
        });
        const removal: RemovalRecord = {
          crawlId: crawl.id,
          crawlName: crawl.name,
          crawlStartedAt: crawl.startedAt.toISOString(),
          removedAt: at.toISOString(),
        };
        await this.feeds.appendToPerson(tx, gone, { kind: 'crawl', id: crawl.id, record: null });
        await this.feeds.appendToPerson(tx, gone, {
          kind: 'removal',
          id: crawl.id,
          record: removal,
        });
      },
    );
  }

  /**
   * Makes a member an admin, one among equals. Someone who is an admin already stays one and
   * nothing is written. The role is in the crawl's feed only, so nobody's row but the caller's is
   * needed.
   */
  makeAdmin(identity: Identity, crawlId: string, targetId: string): Promise<void> {
    const { personId } = identity;
    const readable = uuidSchema.safeParse(targetId).success;
    return this.locks.inCrawl(
      identity,
      crawlId,
      () => Promise.resolve([]),
      async (tx, crawl) => {
        const caller = await tx.findOneBy(CrawlMember, { crawlId, personId });
        if (!caller) throw crawlNotFound();
        if (crawl.endedAt) throw crawlEnded();
        const target = await this.member(tx, crawlId, readable ? targetId : null);
        if (!target) {
          throw apiError(409, 'member_gone', 'This person is not in the crawl any more');
        }
        if (!caller.isAdmin) {
          throw apiError(403, 'not_admin', 'Only an admin can make someone an admin');
        }
        if (target.isAdmin) return;
        await this.setRole(tx, target, true);
        // The requests only an admin may answer are theirs now: they are written again, because
        // the new admin's device has read past them.
        await this.requests.showAgain(tx, crawl, 'only-admins', false);
      },
    );
  }

  /**
   * The caller stops being an admin, and stays a member. The crawl's only admin cannot: a crawl
   * with members has an admin. Someone who is no admin has nothing to step down from, and is
   * answered as done: the call says what the caller wants to be, and they are.
   */
  stepDown(identity: Identity, crawlId: string): Promise<void> {
    const { personId } = identity;
    return this.locks.inCrawl(
      identity,
      crawlId,
      () => Promise.resolve([]),
      async (tx, crawl) => {
        const caller = await tx.findOneBy(CrawlMember, { crawlId, personId });
        if (!caller) throw crawlNotFound();
        if (crawl.endedAt) throw crawlEnded();
        if (!caller.isAdmin) return;
        const admins = await tx.countBy(CrawlMember, { crawlId, isAdmin: true });
        if (admins < 2) {
          throw apiError(409, 'only_admin', 'You are the only admin. Make someone else one first');
        }
        await this.setRole(tx, caller, false);
        // The requests only an admin may answer are no longer theirs: each is gone, and written
        // again for the admins.
        await this.requests.showAgain(tx, crawl, 'only-admins', true);
      },
    );
  }

  private member(
    tx: EntityManager,
    crawlId: string,
    personId: string | null,
  ): Promise<CrawlMember | null> {
    return personId === null
      ? Promise.resolve(null)
      : tx.findOneBy(CrawlMember, { crawlId, personId });
  }

  /** The member's role, and their record in the crawl's feed. The caller holds the crawl's row. */
  private async setRole(tx: EntityManager, member: CrawlMember, isAdmin: boolean): Promise<void> {
    const { crawlId, personId } = member;
    member.isAdmin = isAdmin;
    await tx.update(CrawlMember, { crawlId, personId }, { isAdmin });
    const person = await tx.findOneOrFail(Person, {
      where: { id: personId },
      select: { name: true },
    });
    await this.feeds.appendToCrawl(tx, crawlId, {
      kind: 'member',
      id: personId,
      record: toMemberRecord(member, person),
    });
  }
}
