import type { CrawlRecord } from '@izi-crawler/shared';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { z } from 'zod';
import { apiError } from '../common/api-error.js';
import { Clock } from '../common/clock.js';
import { PersonEvents } from '../common/person-events.js';
import { FeedService } from '../feeds/feed.service.js';
import { Person } from '../identity/person.entity.js';
import type { Identity } from '../identity/token.service.js';
import type { ActionContext, ActionOutcome } from '../sync/action-handler.js';
import { toCrawlRecord, toMemberRecord } from './crawl-record.js';
import { CrawlMember } from './crawl-member.entity.js';
import { Crawl } from './crawl.entity.js';

const uuidSchema = z.uuid();

const crawlNotFound = () => apiError(404, 'crawl_not_found', 'No such crawl');

/**
 * Starting and ending crawls. A person is in at most one active crawl. Transactions lock persons
 * first, then crawls: ending and a person leaving take crawls in ascending ID, a push in the order
 * of its actions.
 */
@Injectable()
export class CrawlsService implements OnModuleInit {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(FeedService) private readonly feeds: FeedService,
    @Inject(PersonEvents) private readonly events: PersonEvents,
  ) {}

  onModuleInit(): void {
    this.events.onLeaving((tx, personId) => this.personLeaving(tx, personId));
  }

  /**
   * Runs in the push transaction, which holds the lock on the person's row: two starts by one
   * person never run at the same time, so the "one active crawl" check holds.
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
    if (!uuidSchema.safeParse(crawlId).success) return Promise.reject(crawlNotFound());
    return this.ds.transaction(async (tx) => {
      const before = await tx.find(CrawlMember, { where: { crawlId }, select: { personId: true } });
      if (!before.some((m) => m.personId === identity.personId)) throw crawlNotFound();

      await tx.query('SELECT id FROM persons WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [
        before.map((m) => m.personId),
      ]);
      await tx.query('SELECT id FROM crawls WHERE id = $1 FOR UPDATE', [crawlId]);

      const caller = await tx.findOneBy(CrawlMember, { crawlId, personId: identity.personId });
      if (!caller) throw crawlNotFound();
      if (!caller.isAdmin) throw apiError(403, 'not_admin', 'Only an admin can end the crawl');

      const crawl = await tx.findOneByOrFail(Crawl, { id: crawlId });
      if (crawl.endedAt) return toCrawlRecord(crawl);

      crawl.endedAt = this.clock.now();
      await tx.update(Crawl, { id: crawlId }, { endedAt: crawl.endedAt });
      const record = toCrawlRecord(crawl);
      await this.feeds.appendToCrawl(tx, crawlId, { kind: 'crawl', id: crawlId, record });
      const members = await tx.find(CrawlMember, {
        where: { crawlId },
        order: { personId: 'ASC' },
      });
      for (const member of members) {
        await this.feeds.appendToPerson(tx, member.personId, {
          kind: 'crawl',
          id: crawlId,
          record,
        });
      }
      return record;
    });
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
