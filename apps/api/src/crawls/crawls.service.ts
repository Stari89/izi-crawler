import type { CrawlDetailsRecord, CrawlRecord, CrawlSettingsRequest } from '@izi-crawler/shared';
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
import { toCrawlDetailsRecord, toCrawlRecord, toMemberRecord } from './crawl-record.js';
import { CrawlMember } from './crawl-member.entity.js';
import { Crawl } from './crawl.entity.js';
import { InviteCodes } from './invite-codes.js';

/**
 * Starting and ending crawls, and their settings. A person is in at most one active crawl.
 * Transactions lock persons first, in ascending ID, then crawls, in ascending ID (`CrawlLocks`): a
 * call on one crawl runs in `inCrawl`, and a push locks the person's crawls that are on before its
 * first action.
 */
@Injectable()
export class CrawlsService implements OnModuleInit {
  constructor(
    @Inject(CrawlLocks) private readonly locks: CrawlLocks,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(FeedService) private readonly feeds: FeedService,
    @Inject(PersonEvents) private readonly events: PersonEvents,
    @Inject(InviteCodes) private readonly codes: InviteCodes,
  ) {}

  onModuleInit(): void {
    this.events.onLeaving((tx, personId) => this.personLeaving(tx, personId));
  }

  /**
   * Runs in the push transaction, which holds the lock on the person's row: two starts by one
   * person never run at the same time, so the "one active crawl" check holds. The crawl's row is
   * new, so the locks its appends take are on a row nobody else can see yet. The server makes the
   * invite code here; when another start picked the same one at this moment the insert fails on
   * the unique index, and the whole push is run again (`retryTransaction`).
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
      inviteCode: await this.codes.free(tx),
      letsIn: 'admins',
      startedBy: personId,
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
    await this.feeds.appendToCrawl(tx, crawlId, {
      kind: 'crawl-details',
      id: crawlId,
      record: toCrawlDetailsRecord(crawl, person.name),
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
   * end is written to the crawl's feed and to each member's. The invite code goes with the end,
   * so the codes in use are those of crawls that are on, and a look-up cannot tell an ended crawl
   * from a wrong code. (The database does not insist on it: see the migration.)
   */
  async endLocked(tx: EntityManager, crawl: Crawl): Promise<CrawlRecord> {
    crawl.endedAt = this.clock.now();
    crawl.inviteCode = null;
    await tx.update(Crawl, { id: crawl.id }, { endedAt: crawl.endedAt, inviteCode: null });
    const record = toCrawlRecord(crawl);
    await this.feeds.appendToCrawl(tx, crawl.id, { kind: 'crawl', id: crawl.id, record });
    await this.feeds.appendToCrawl(tx, crawl.id, {
      kind: 'crawl-details',
      id: crawl.id,
      record: await this.detailsOf(tx, crawl),
    });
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
   * Changes the name and who lets people in; an admin only, and only while the crawl is on. A key
   * that is left out, or that says what the crawl has already, changes nothing and writes nothing,
   * so the call is safe to send twice.
   *
   * The name is written to the crawl's feed only: members read it there. The persons' feeds get
   * the crawl's record again when it ends, with the name it has then.
   *
   * The call writes to no feed but the crawl's, so it needs no person but the caller. When join
   * requests exist, a change of `letsIn` also writes each waiting request's record in its
   * person's feed: those persons are then needed here.
   */
  changeSettings(
    identity: Identity,
    crawlId: string,
    request: CrawlSettingsRequest,
  ): Promise<void> {
    const { personId } = identity;
    return this.locks.inCrawl(
      identity,
      crawlId,
      () => Promise.resolve([]),
      async (tx, crawl) => {
        const caller = await tx.findOneBy(CrawlMember, { crawlId, personId });
        if (!caller) throw crawlNotFound();
        if (!caller.isAdmin) throw apiError(403, 'not_admin', 'Only an admin can change the crawl');
        if (crawl.endedAt) throw apiError(409, 'crawl_ended', 'The crawl has ended');

        if (request.name !== undefined && request.name !== crawl.name) {
          crawl.name = request.name;
          await tx.update(Crawl, { id: crawlId }, { name: crawl.name });
          await this.feeds.appendToCrawl(tx, crawlId, {
            kind: 'crawl',
            id: crawlId,
            record: toCrawlRecord(crawl),
          });
        }
        if (request.letsIn !== undefined && request.letsIn !== crawl.letsIn) {
          crawl.letsIn = request.letsIn;
          await tx.update(Crawl, { id: crawlId }, { letsIn: crawl.letsIn });
          await this.feeds.appendToCrawl(tx, crawlId, {
            kind: 'crawl-details',
            id: crawlId,
            record: await this.detailsOf(tx, crawl),
          });
        }
      },
    );
  }

  /** The crawl's details record as it is now, with the starter's name as it is now. */
  private async detailsOf(tx: EntityManager, crawl: Crawl): Promise<CrawlDetailsRecord> {
    const starter = crawl.startedBy
      ? await tx.findOne(Person, { where: { id: crawl.startedBy }, select: { name: true } })
      : null;
    return toCrawlDetailsRecord(crawl, starter?.name ?? null);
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
   * Locks every crawl the person is in or started, in ascending ID, before it writes. Then, crawl
   * by crawl: the person is no longer its starter (the column has no foreign key, see the migration:
   * this is what keeps it from naming a person who is gone), and is taken out of it: a crawl left with no
   * member is deleted with its feed, the others get a member gone change. A crawl that is on and
   * that the person started also gets its details again, without the starter's name; an ended
   * crawl keeps the names it ended with.
   */
  async personLeaving(tx: EntityManager, personId: string): Promise<void> {
    for (const crawlId of await this.locks.lockEveryCrawlOf(tx, personId)) {
      const crawl = await tx.findOneByOrFail(Crawl, { id: crawlId });
      const started = crawl.startedBy === personId;
      if (started) {
        crawl.startedBy = null;
        await tx.update(Crawl, { id: crawlId }, { startedBy: null });
      }
      const left = await tx.delete(CrawlMember, { crawlId, personId });
      if (left.affected && (await tx.countBy(CrawlMember, { crawlId })) === 0) {
        await tx.delete(Crawl, { id: crawlId });
        continue;
      }
      if (left.affected) {
        // Passing the admin role on when the last admin leaves belongs to a later slice.
        await this.feeds.appendToCrawl(tx, crawlId, { kind: 'member', id: personId, record: null });
      }
      if (started && !crawl.endedAt) {
        await this.feeds.appendToCrawl(tx, crawlId, {
          kind: 'crawl-details',
          id: crawlId,
          record: toCrawlDetailsRecord(crawl, null),
        });
      }
    }
  }
}
