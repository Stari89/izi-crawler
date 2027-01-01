import type { CrawlDetailsRecord, CrawlRecord, CrawlSettingsRequest } from '@izi-crawler/shared';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { apiError } from '../common/api-error.js';
import { TryAgain } from '../common/retry-transaction.js';
import { Clock } from '../common/clock.js';
import { PersonEvents } from '../common/person-events.js';
import { FeedService } from '../feeds/feed.service.js';
import { Person } from '../identity/person.entity.js';
import type { Identity } from '../identity/token.service.js';
import type { ActionContext, ActionOutcome } from '../sync/action-handler.js';
import { CrawlLocks, crawlEnded, crawlNotFound } from './crawl-locks.js';
import { toCrawlDetailsRecord, toCrawlRecord, toMemberRecord } from './crawl-record.js';
import { CrawlMember } from './crawl-member.entity.js';
import { Crawl } from './crawl.entity.js';
import { InviteCodes } from './invite-codes.js';
import { JoinRequests } from './join-requests.js';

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
    @Inject(JoinRequests) private readonly requests: JoinRequests,
  ) {}

  onModuleInit(): void {
    this.events.onLeavingNeeds((tx, personId) => this.leavingNeeds(tx, personId));
    this.events.onLeaving((tx, personId, held) => this.personLeaving(tx, personId, held));
  }

  /**
   * Runs in the push transaction, which holds the lock on the person's row: two starts by one
   * person never run at the same time, so the "one active crawl" check holds. The crawl's row is
   * new, so the locks its appends take are on a row nobody else can see yet. The server makes the
   * invite code here; when another start picked the same one at this moment the insert fails on
   * the unique index, and the whole push is run again (`retryTransaction`).
   *
   * A request of the person that waits in another crawl is dropped by the start. The screens do
   * not offer a start while one waits; if one arrives all the same, losing a request costs a tap
   * and a refused start would cost a crawl.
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
    await this.requests.dropWaitingOf(tx, personId);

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
      (tx) => this.endNeeds(tx, crawlId, personId),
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
   * Ends a crawl that is on. The caller holds the crawl's row, the row of every member and the
   * row of everyone with a request, waiting or declined: the end is written to the crawl's feed,
   * to each member's, and to each requester's. The invite code goes with the end,
   * so the codes in use are those of crawls that are on, and a look-up cannot tell an ended crawl
   * from a wrong code. (The database does not insist on it: see the migration.)
   *
   * No request outlives the crawl. The crawl's feed gets a gone for each waiting one first, so
   * it ends on its `crawl` and `crawl-details` records.
   */
  async endLocked(tx: EntityManager, crawl: Crawl): Promise<CrawlRecord> {
    const code = crawl.inviteCode;
    crawl.endedAt = this.clock.now();
    crawl.inviteCode = null;
    await tx.update(Crawl, { id: crawl.id }, { endedAt: crawl.endedAt, inviteCode: null });
    await this.requests.endAll(tx, crawl, code, true);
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
   * A change of the name writes to no feed but the crawl's, so it needs no person but the
   * caller. A change of `letsIn` also writes each waiting request's record again in its person's
   * feed, with who answers now: an admin's call that names `letsIn` holds those persons too.
   * Anyone else's call holds nobody but the caller, and is refused.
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
      async (tx) => {
        if (request.letsIn === undefined) return [];
        const admin = await tx.existsBy(CrawlMember, { crawlId, personId, isAdmin: true });
        return admin ? this.requests.requesters(tx, crawlId, 'waiting') : [];
      },
      async (tx, crawl) => {
        const caller = await tx.findOneBy(CrawlMember, { crawlId, personId });
        if (!caller) throw crawlNotFound();
        if (!caller.isAdmin) throw apiError(403, 'not_admin', 'Only an admin can change the crawl');
        if (crawl.endedAt) throw crawlEnded();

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
          await this.requests.writeWaitingAgain(tx, crawl);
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
   * The persons an end needs, when the caller is a member: every member, and everyone with a
   * request, waiting or declined. For anyone else nobody, so that a stranger's call locks no
   * row but their own before it is answered 404.
   */
  private async endNeeds(tx: EntityManager, crawlId: string, callerId: string): Promise<string[]> {
    const members = await tx.find(CrawlMember, { where: { crawlId }, select: { personId: true } });
    const ids = members.map((member) => member.personId);
    if (!ids.includes(callerId)) return [];
    return [...ids, ...(await this.requests.requesters(tx, crawlId, 'all'))];
  }

  /**
   * The other persons "Delete my data" writes to: everyone with a request in a crawl the person
   * is the only member of. That crawl goes with the person, and its requests end with it.
   */
  private async leavingNeeds(tx: EntityManager, personId: string): Promise<string[]> {
    const rows: { person_id: string }[] = await tx.query(
      `SELECT DISTINCT r.person_id FROM join_requests r
       WHERE r.person_id <> $1
         AND EXISTS (SELECT 1 FROM crawl_members m
                     WHERE m.crawl_id = r.crawl_id AND m.person_id = $1)
         AND NOT EXISTS (SELECT 1 FROM crawl_members o
                         WHERE o.crawl_id = r.crawl_id AND o.person_id <> $1)`,
      [personId],
    );
    return rows.map((row) => row.person_id);
  }

  /**
   * Runs in the transaction that deletes the person, which holds the rows in `held`: the person's
   * and those `leavingNeeds` named before any lock was taken. Locks every crawl the person is
   * tied to, in ascending ID, before it writes. With those held nobody can join, leave or ask, so
   * the needs are read again and are final: when they name someone who is not held, the whole
   * deletion is run again.
   *
   * Then, crawl by crawl, it does all the deleting itself, so the delete of the person's row
   * cascades into no crawl:
   * - The person's own request goes; the crawl's feed is told of a waiting one.
   * - The person is no longer its starter (the column has no foreign key, see the migration:
   *   this is what keeps it from naming a person who is gone). A crawl that is on also gets its
   *   details again, without the starter's name; an ended crawl keeps the names it ended with.
   * - The person is taken out of it. Others remain: a member gone change, and when the person
   *   was the last admin the role passes to the member who has been in the crawl longest (on a
   *   tie the lowest ID), in an ended crawl too: a crawl with members has an admin. Nobody
   *   remains: every request of the crawl ends as at an end, so nobody waits for ever, and the
   *   crawl is deleted with its feed.
   *
   * The older `member` records keep the person's name in a crawl others are still in (#78).
   */
  async personLeaving(
    tx: EntityManager,
    personId: string,
    held: ReadonlySet<string>,
  ): Promise<void> {
    const crawlIds = await this.locks.lockEveryCrawlOf(tx, personId);
    const needs = await this.leavingNeeds(tx, personId);
    if (needs.some((id) => !held.has(id))) throw new TryAgain();

    for (const crawlId of crawlIds) {
      const crawl = await tx.findOneByOrFail(Crawl, { id: crawlId });
      await this.requests.dropOf(tx, crawlId, personId);
      const started = crawl.startedBy === personId;
      if (started) {
        crawl.startedBy = null;
        await tx.update(Crawl, { id: crawlId }, { startedBy: null });
      }
      const membership = await tx.findOneBy(CrawlMember, { crawlId, personId });
      if (membership) {
        await tx.delete(CrawlMember, { crawlId, personId });
        if ((await tx.countBy(CrawlMember, { crawlId })) === 0) {
          await this.requests.endAll(tx, crawl, crawl.inviteCode, false);
          await tx.delete(Crawl, { id: crawlId });
          continue;
        }
        await this.feeds.appendToCrawl(tx, crawlId, { kind: 'member', id: personId, record: null });
        if (membership.isAdmin) await this.passAdminOn(tx, crawlId);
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

  /**
   * When the crawl has members and no admin, the member who has been in it longest becomes one
   * (on a tie the lowest ID). The caller holds the crawl's row. The role is in the crawl's feed
   * only, so the new admin's own row is not needed.
   */
  private async passAdminOn(tx: EntityManager, crawlId: string): Promise<void> {
    if (await tx.existsBy(CrawlMember, { crawlId, isAdmin: true })) return;
    const next = await tx.findOne(CrawlMember, {
      where: { crawlId },
      order: { joinedAt: 'ASC', personId: 'ASC' },
    });
    if (!next) return;
    next.isAdmin = true;
    await tx.update(CrawlMember, { crawlId, personId: next.personId }, { isAdmin: true });
    const person = await tx.findOneOrFail(Person, {
      where: { id: next.personId },
      select: { name: true },
    });
    await this.feeds.appendToCrawl(tx, crawlId, {
      kind: 'member',
      id: next.personId,
      record: toMemberRecord(next, person),
    });
  }
}
