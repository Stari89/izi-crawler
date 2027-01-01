import type { CrawlRecord } from '@izi-crawler/shared';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { apiError } from '../common/api-error.js';
import { Clock } from '../common/clock.js';
import { PersonEvents } from '../common/person-events.js';
import { FeedService } from '../feeds/feed.service.js';
import { Person } from '../identity/person.entity.js';
import type { Identity } from '../identity/token.service.js';
import type { ActionContext, ActionOutcome } from '../sync/action-handler.js';
import { CrawlLocks, crawlNotFound } from './crawl-locks.js';
import { toCrawlRecord, toMemberRecord } from './crawl-record.js';
import { CrawlMember } from './crawl-member.entity.js';
import { Crawl } from './crawl.entity.js';

/**
 * Starting and ending crawls. A person is in at most one active crawl. Transactions lock persons
 * first, in ascending ID, then crawls, in ascending ID (`CrawlLocks`): a call on one crawl runs in
 * `inCrawl`, and a push locks the person's crawls that are on before its first action.
 */
@Injectable()
export class CrawlsService implements OnModuleInit {
  constructor(
    @Inject(CrawlLocks) private readonly locks: CrawlLocks,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(FeedService) private readonly feeds: FeedService,
    @Inject(PersonEvents) private readonly events: PersonEvents,
  ) {}

  onModuleInit(): void {
    this.events.onLeaving((tx, personId) => this.personLeaving(tx, personId));
  }

  /**
   * Runs in the push transaction, which holds the lock on the person's row: two starts by one
   * person never run at the same time, so the "one active crawl" check holds. The crawl's row is
   * new, so the locks its appends take are on a row nobody else can see yet.
   */
  async start(ctx: ActionContext, crawlId: string): Promise<ActionOutcome> {
    const { tx, personId } = ctx;
    if (await tx.existsBy(Crawl, { id: crawlId })) {
      return { status: 'refused', code: 'invalid_action' };
    }
    const active: unknown[] = await tx.query(
      `SELECT 1 FROM crawl_members m JOIN crawls c ON c.id = m.crawl_id
       WHERE m.person_id = $1 AND c.ended_at IS NULL LIMIT 1`,
      [personId],
    );
    if (active.length > 0) return { status: 'refused', code: 'already_in_crawl' };

    const crawl = tx.create(Crawl, {
      id: crawlId,
      name: null,
      startedAt: ctx.happenedAt,
      endedAt: null,
      createdAt: ctx.now,
    });
    await tx.insert(Crawl, crawl);
    const member = tx.create(CrawlMember, {
      crawlId,
      personId,
      isAdmin: true,
      joinedAt: ctx.happenedAt,
    });
    await tx.insert(CrawlMember, member);

    const person = await tx.findOneByOrFail(Person, { id: personId });
    const record = toCrawlRecord(crawl);
    await this.feeds.appendToCrawl(tx, crawlId, { kind: 'crawl', id: crawlId, record });
    await this.feeds.appendToCrawl(tx, crawlId, {
      kind: 'member',
      id: personId,
      record: toMemberRecord(member, person),
    });
    await this.feeds.appendToPerson(tx, personId, { kind: 'crawl', id: crawlId, record });
    return { status: 'accepted' };
  }

  /** Ends the crawl; an admin only. Ending an ended crawl changes nothing. */
  end(identity: Identity, crawlId: string): Promise<CrawlRecord> {
    const { personId } = identity;
    return this.locks.inCrawl(
      identity,
      crawlId,
      (tx) => this.crewOf(tx, crawlId, personId),
      async (tx, crawl) => {
        const caller = await tx.findOneBy(CrawlMember, { crawlId, personId });
        if (!caller) throw crawlNotFound();
        if (!caller.isAdmin) throw apiError(403, 'not_admin', 'Only an admin can end the crawl');
        if (crawl.endedAt) return toCrawlRecord(crawl);
        return this.endLocked(tx, crawl);
      },
    );
  }

  /**
   * Ends a crawl that is on. The caller holds the crawl's row and the row of every member: the
   * end is written to the crawl's feed and to each member's.
   */
  async endLocked(tx: EntityManager, crawl: Crawl): Promise<CrawlRecord> {
    crawl.endedAt = this.clock.now();
    await tx.update(Crawl, { id: crawl.id }, { endedAt: crawl.endedAt });
    const record = toCrawlRecord(crawl);
    await this.feeds.appendToCrawl(tx, crawl.id, { kind: 'crawl', id: crawl.id, record });
    const members = await tx.find(CrawlMember, {
      where: { crawlId: crawl.id },
      order: { personId: 'ASC' },
      select: { personId: true },
    });
    for (const member of members) {
      await this.feeds.appendToPerson(tx, member.personId, {
        kind: 'crawl',
        id: crawl.id,
        record,
      });
    }
    return record;
  }

  /**
   * The persons an end needs: every member, when the caller is one. For anyone else nobody, so
   * that a stranger's call locks no member's row before it is answered 404.
   */
  private async crewOf(tx: EntityManager, crawlId: string, callerId: string): Promise<string[]> {
    const members = await tx.find(CrawlMember, { where: { crawlId }, select: { personId: true } });
    const ids = members.map((member) => member.personId);
    return ids.includes(callerId) ? ids : [];
  }

  /**
   * Runs in the transaction that deletes the person, which holds the lock on the person's row.
   * Takes the person out of every crawl, in ascending crawl ID: a crawl left with no member is
   * deleted with its feed, the others get a member gone change.
   */
  async personLeaving(tx: EntityManager, personId: string): Promise<void> {
    const memberships = await tx.find(CrawlMember, {
      where: { personId },
      order: { crawlId: 'ASC' },
      select: { crawlId: true },
    });
    for (const { crawlId } of memberships) {
      await tx.query('SELECT id FROM crawls WHERE id = $1 FOR UPDATE', [crawlId]);
      await tx.delete(CrawlMember, { crawlId, personId });
      if ((await tx.countBy(CrawlMember, { crawlId })) === 0) {
        await tx.delete(Crawl, { id: crawlId });
        continue;
      }
      // Passing the admin role on when the last admin leaves belongs to a later feature.
      await this.feeds.appendToCrawl(tx, crawlId, { kind: 'member', id: personId, record: null });
    }
  }
}
