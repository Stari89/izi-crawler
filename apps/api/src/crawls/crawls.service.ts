import type {
  CrawlDetailsRecord,
  CrawlRecord,
  CrawlSettingsRequest,
  MyCrawlRecord,
} from '@izi-crawler/shared';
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
import { CheckIns } from './check-ins.js';
import { CrawlLocks, crawlEnded, crawlNotFound } from './crawl-locks.js';
import {
  toCrawlDetailsRecord,
  toCrawlRecord,
  toMemberRecord,
  toMyCrawlRecord,
} from './crawl-record.js';
import { CrawlMember } from './crawl-member.entity.js';
import { CrawlPastMember } from './crawl-past-member.entity.js';
import { Crawl } from './crawl.entity.js';
import { InviteCodes } from './invite-codes.js';
import { JoinRequests } from './join-requests.js';

/**
 * Starting, leaving and ending crawls, and their settings. A person is in at most one active crawl.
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
    @Inject(CheckIns) private readonly checkIns: CheckIns,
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
      startedByName: null,
    });
    const person = await tx.findOneByOrFail(Person, { id: personId });
    crawl.startedByName = person.name;
    await tx.insert(Crawl, crawl);
    const member = tx.create(CrawlMember, {
      crawlId,
      personId,
      isAdmin: true,
      joinedAt: ctx.happenedAt,
    });
    await tx.insert(CrawlMember, member);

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
      record: toCrawlDetailsRecord(crawl, crawl.startedByName),
    });
    await this.feeds.appendToPerson(tx, personId, {
      kind: 'crawl',
      id: crawlId,
      record: toMyCrawlRecord(crawl, null),
    });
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
   * Leaves the crawl. The leaver keeps the crawl as it was when they left: from now on they read
   * its feed up to this moment and no further, and all of it once it has ended. They can ask to
   * join again like anyone, and come back as a plain member.
   *
   * - Others remain: the crawl's feed says the member is gone, and when the leaver was the last
   *   admin the role passes on (`passAdminOn`).
   * - Nobody remains: the crawl ends, as at "End the crawl".
   *
   * The one call on a crawl that does not answer 404 to every non-member: someone who left
   * already gets their record again, so the call is safe to send twice. Anyone else who is not a
   * member gets the 404 of a crawl that does not exist, before anything else is looked at.
   */
  leave(identity: Identity, crawlId: string): Promise<MyCrawlRecord> {
    const { personId } = identity;
    return this.locks.inCrawl(
      identity,
      crawlId,
      (tx) => this.leaveNeeds(tx, crawlId, personId),
      async (tx, crawl) => {
        const member = await tx.findOneBy(CrawlMember, { crawlId, personId });
        if (!member) {
          if (!(await tx.existsBy(CrawlPastMember, { crawlId, personId, how: 'left' }))) {
            throw crawlNotFound();
          }
          return this.asTheLeaverHasIt(tx, crawlId, personId);
        }
        if (crawl.endedAt) throw crawlEnded();

        const at = this.clock.now();
        await tx.delete(CrawlMember, { crawlId, personId });
        // A row of an earlier going that an older API left beside the member's row is replaced.
        await tx.delete(CrawlPastMember, { crawlId, personId });
        // The number is set below, when everything the leaver may still read has been written.
        await tx.insert(CrawlPastMember, { crawlId, personId, how: 'left', at, feedSeqAt: 0 });
        await this.feeds.appendToCrawl(tx, crawlId, { kind: 'member', id: personId, record: null });
        const remain = (await tx.countBy(CrawlMember, { crawlId })) > 0;
        if (remain) {
          // The requests the leaver could answer are no longer theirs: each is gone, within what
          // they still read, and written again for those who may answer.
          await this.requests.showAgain(tx, crawl, member.isAdmin ? 'all' : 'any-member', true);
          if (member.isAdmin) await this.passAdminOn(tx, crawl);
        } else {
          // Writes the leaver's own record too: they are among those who left by now.
          await this.endLocked(tx, crawl);
        }
        await tx.query(
          `UPDATE crawl_past_members SET feed_seq_at = (SELECT feed_seq FROM crawls WHERE id = $1)
           WHERE crawl_id = $1 AND person_id = $2`,
          [crawlId, personId],
        );
        const record = toMyCrawlRecord(crawl, at);
        if (remain) {
          await this.feeds.appendToPerson(tx, personId, { kind: 'crawl', id: crawlId, record });
        }
        return record;
      },
    );
  }

  /**
   * Ends a crawl that is on. The caller holds the crawl's row, the row of every member, of
   * everyone who left and of everyone with a request, waiting or declined: the end is written to
   * the crawl's feed and to each of theirs. The invite code goes with the end,
   * so the codes in use are those of crawls that are on, and a look-up cannot tell an ended crawl
   * from a wrong code. (The database does not insist on it: see the migration.)
   *
   * No request outlives the crawl. The crawl's feed gets a gone for each waiting one first, so
   * the end's own records are its `crawl` and `crawl-details`, written last. (The feed does not
   * end there: a check-in that arrives late is written after them.)
   *
   * The record in a person's own feed is built per person: for someone who left it carries when
   * they left, and one record for all would clear that on their device. From the end on, those
   * who left read the whole feed (`readableCrawls`). Someone who was removed is told nothing.
   */
  async endLocked(tx: EntityManager, crawl: Crawl): Promise<CrawlRecord> {
    crawl.endedAt = this.clock.now();
    crawl.inviteCode = null;
    await tx.update(Crawl, { id: crawl.id }, { endedAt: crawl.endedAt, inviteCode: null });
    await this.requests.endAll(tx, crawl, true);
    const record = toCrawlRecord(crawl);
    await this.feeds.appendToCrawl(tx, crawl.id, { kind: 'crawl', id: crawl.id, record });
    await this.feeds.appendToCrawl(tx, crawl.id, {
      kind: 'crawl-details',
      id: crawl.id,
      record: this.detailsOf(crawl),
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
        record: toMyCrawlRecord(crawl, null),
      });
    }
    const left = await tx.find(CrawlPastMember, {
      where: { crawlId: crawl.id, how: 'left' },
      order: { personId: 'ASC' },
    });
    const memberIds = new Set(members.map((member) => member.personId));
    for (const one of left) {
      // A member comes first: a row of an earlier leaving beside their own (see `leave`) is not
      // a second record.
      if (memberIds.has(one.personId)) continue;
      await this.feeds.appendToPerson(tx, one.personId, {
        kind: 'crawl',
        id: crawl.id,
        record: toMyCrawlRecord(crawl, one.at),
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
            record: this.detailsOf(crawl),
          });
          await this.requests.writeWaitingAgain(tx, crawl);
          // Who may answer the requests of people who were not removed changed: the members who
          // are no admins get them, or lose them.
          await this.requests.showAgain(tx, crawl, 'not-removed', crawl.letsIn === 'admins');
        }
      },
    );
  }

  /**
   * The crawl's details record as it is now, with the starter's name the crawl keeps: the one
   * they have while they are in it, the one they had when they went after that.
   */
  private detailsOf(crawl: Crawl): CrawlDetailsRecord {
    return toCrawlDetailsRecord(crawl, crawl.startedByName);
  }

  /**
   * The persons an end needs, when the caller is a member: every member, everyone who left, and
   * everyone with a request, waiting or declined. For anyone else nobody, so that a stranger's
   * call locks no row but their own before it is answered 404.
   */
  private async endNeeds(tx: EntityManager, crawlId: string, callerId: string): Promise<string[]> {
    const members = await tx.find(CrawlMember, { where: { crawlId }, select: { personId: true } });
    const ids = members.map((member) => member.personId);
    if (!ids.includes(callerId)) return [];
    return [...ids, ...(await this.othersAnEndWritesTo(tx, crawlId))];
  }

  /**
   * The persons a leave needs besides the caller. Nobody while other members remain: the leave
   * then writes to the crawl's feed and the leaver's own. When the caller is the only member the
   * crawl ends with them, and the end writes to everyone who left and everyone with a request.
   * For a caller who is not a member nobody, as everywhere.
   */
  private async leaveNeeds(
    tx: EntityManager,
    crawlId: string,
    callerId: string,
  ): Promise<string[]> {
    const members = await tx.find(CrawlMember, { where: { crawlId }, select: { personId: true } });
    if (members.length !== 1 || members[0]!.personId !== callerId) return [];
    return this.othersAnEndWritesTo(tx, crawlId);
  }

  /** Besides the members: everyone who left the crawl, and everyone with a request in it. */
  private async othersAnEndWritesTo(tx: EntityManager, crawlId: string): Promise<string[]> {
    const left = await tx.find(CrawlPastMember, {
      where: { crawlId, how: 'left' },
      select: { personId: true },
    });
    return [
      ...left.map((one) => one.personId),
      ...(await this.requests.requesters(tx, crawlId, 'all')),
    ];
  }

  /**
   * The other persons "Delete my data" writes to, in the crawls the person is the only member
   * of: everyone with a request there (the requests end with the crawl), and everyone who left
   * one that is on (it ends, and they are told).
   */
  private async leavingNeeds(tx: EntityManager, personId: string): Promise<string[]> {
    const rows: { person_id: string }[] = await tx.query(
      `WITH alone AS (
         SELECT m.crawl_id FROM crawl_members m
         WHERE m.person_id = $1
           AND NOT EXISTS (SELECT 1 FROM crawl_members o
                           WHERE o.crawl_id = m.crawl_id AND o.person_id <> $1)
       )
       SELECT r.person_id FROM join_requests r
       WHERE r.crawl_id IN (SELECT crawl_id FROM alone) AND r.person_id <> $1
       UNION
       SELECT p.person_id FROM crawl_past_members p JOIN crawls c ON c.id = p.crawl_id
       WHERE p.crawl_id IN (SELECT crawl_id FROM alone) AND p.how = 'left'
         AND c.ended_at IS NULL`,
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
   *   this is what keeps it from naming a person who is gone), and the crawl keeps no name for
   *   its starter. Its feed gets its details again, without the name, in an ended crawl too.
   * - The person's name goes from what the crawl's feed already holds (#78): from every older
   *   `member` record of theirs, from every record of a request of theirs, and, when they
   *   started it, from every older `crawl-details` record. A feed keeps its history, and whoever
   *   may read it reads it again from its start: after this it has nothing that names them. The
   *   devices that read those records before are put right by what is appended: the member is
   *   gone, a waiting request is gone, and the details are written again.
   * - What the person checked in stays, under nobody's name (`CheckIns.forget`): the stops are
   *   the crawl's. Their ID and name go from every `check-in` record the feed holds, and each
   *   check-in that is still there is written again.
   * - The person is taken out of it. Others remain: a member gone change, and when the person
   *   was the last admin the role passes to the member who has been in the crawl longest (on a
   *   tie the lowest ID), in an ended crawl too: a crawl with members has an admin. Nobody
   *   remains, but someone left it earlier: the member gone change, and a crawl that is on ends,
   *   as at "End the crawl", so those who left keep it and can read all of it. Nobody remains and
   *   nobody left: every request of the crawl ends as at an end, so nobody waits for ever, and
   *   the crawl is deleted with its feed.
   * - The person left it or was removed from it: that row goes. An ended crawl that now has no
   *   member and nobody who left is deleted: nobody could read it again.
   *
   * A crawl the person only ever asked to join (and was declined by, or cancelled) is locked too,
   * for the name in the records of those requests.
   */
  async personLeaving(
    tx: EntityManager,
    personId: string,
    held: ReadonlySet<string>,
  ): Promise<void> {
    const crawlIds = await this.locks.lockEveryCrawlOf(tx, personId);
    const needs = await this.leavingNeeds(tx, personId);
    if (needs.some((id) => !held.has(id))) throw new TryAgain();

    const requestIds = await this.requests.everAskedBy(tx, personId);
    for (const crawlId of crawlIds) {
      const crawl = await tx.findOneByOrFail(Crawl, { id: crawlId });
      await this.requests.dropOf(tx, crawlId, personId);
      await this.feeds.blankInCrawl(tx, crawlId, 'member', [personId], 'name', null);
      if (requestIds.length > 0) {
        await this.feeds.blankInCrawl(tx, crawlId, 'join-request', requestIds, 'name', '');
      }
      await this.checkIns.forget(tx, crawlId, personId);
      const started = crawl.startedBy === personId;
      if (started) {
        crawl.startedBy = null;
        crawl.startedByName = null;
        await tx.update(Crawl, { id: crawlId }, { startedBy: null, startedByName: null });
        await this.feeds.blankInCrawl(tx, crawlId, 'crawl-details', null, 'startedByName', null);
      }
      const membership = await tx.findOneBy(CrawlMember, { crawlId, personId });
      if (membership) {
        await tx.delete(CrawlMember, { crawlId, personId });
        // A row of an earlier leaving beside the member's own (see `leave`) goes with it, or it
        // would count as a reader below and go later by the cascade.
        await tx.delete(CrawlPastMember, { crawlId, personId });
        const remain = (await tx.countBy(CrawlMember, { crawlId })) > 0;
        if (!remain && !(await this.hasReaders(tx, crawlId))) {
          await this.requests.endAll(tx, crawl, false);
          await tx.delete(Crawl, { id: crawlId });
          continue;
        }
        await this.feeds.appendToCrawl(tx, crawlId, { kind: 'member', id: personId, record: null });
        if (remain) {
          if (membership.isAdmin) await this.passAdminOn(tx, crawl);
        } else if (!crawl.endedAt) {
          // Only those who left are left: it ends, with its details written there.
          await this.endLocked(tx, crawl);
          continue;
        }
      } else if ((await tx.delete(CrawlPastMember, { crawlId, personId })).affected) {
        if (crawl.endedAt && !(await this.hasReaders(tx, crawlId))) {
          await tx.delete(Crawl, { id: crawlId });
          continue;
        }
      }
      // In an ended crawl too: its members' devices hold the name until they are told.
      if (started) {
        await this.feeds.appendToCrawl(tx, crawlId, {
          kind: 'crawl-details',
          id: crawlId,
          record: this.detailsOf(crawl),
        });
      }
    }
  }

  /**
   * The crawl's record as the feed of someone who left holds it now, unchanged: what a repeated
   * leave is answered with. Never built from the crawl's row: that has what happened since (a new
   * name), which is not theirs to have until the crawl ends, and the end writes them a record.
   */
  private async asTheLeaverHasIt(
    tx: EntityManager,
    crawlId: string,
    personId: string,
  ): Promise<MyCrawlRecord> {
    const record = await this.feeds.latestOfPerson(tx, personId, 'crawl', crawlId);
    if (!record) throw new Error(`Someone who left ${crawlId} has no record of it in their feed`);
    return record as MyCrawlRecord;
  }

  /** Whether anyone can read the crawl's feed: a member, or someone who left. */
  private async hasReaders(tx: EntityManager, crawlId: string): Promise<boolean> {
    return (
      (await tx.existsBy(CrawlMember, { crawlId })) ||
      (await tx.existsBy(CrawlPastMember, { crawlId, how: 'left' }))
    );
  }

  /**
   * When the crawl has members and no admin, the member who has been in it longest becomes one
   * (on a tie the lowest ID). The caller holds the crawl's row. The role is in the crawl's feed
   * only, so the new admin's own row is not needed. The requests only an admin may answer are
   * written again for them (an ended crawl has none).
   */
  private async passAdminOn(tx: EntityManager, crawl: Crawl): Promise<void> {
    const crawlId = crawl.id;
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
    await this.requests.showAgain(tx, crawl, 'only-admins', false);
  }
}
