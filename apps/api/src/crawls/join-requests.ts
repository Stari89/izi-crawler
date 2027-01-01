import {
  type CrawlJoinRequestRecord,
  type JoinRequestStatus,
  type LetsIn,
  type MyJoinRequestRecord,
  removalRecordSchema,
} from '@izi-crawler/shared';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { Clock } from '../common/clock.js';
import { PersonEvents } from '../common/person-events.js';
import { FeedService } from '../feeds/feed.service.js';
import { Person } from '../identity/person.entity.js';
import { toCrawlDetailsRecord, toMemberRecord, toMyCrawlRecord } from './crawl-record.js';
import { CrawlMember } from './crawl-member.entity.js';
import { CrawlPastMember } from './crawl-past-member.entity.js';
import { Crawl } from './crawl.entity.js';
import { JoinRequest } from './join-request.entity.js';

const KIND = 'join-request';

/** What a person's own record says of the crawl. It is the same for every request of the crawl. */
type Card = Omit<MyJoinRequestRecord, 'id' | 'status' | 'askedAt'>;

/** Which of a crawl's waiting requests `showAgain` writes again. */
export type WhichRequests = 'all' | 'only-admins' | 'any-member' | 'not-removed';

/**
 * What happens to requests to join inside a transaction of the `crawls` module. Every method
 * takes the transaction and relies on its caller's locks; none takes a lock of its own.
 *
 * The rule the locks keep: a waiting request is written and deleted with its crawl's row and its
 * person's row held, because it is a record in both feeds. A declined request has no record in
 * the crawl's feed, so its person's row is enough.
 *
 * What a person who is not a member gets of the crawl is only what `card` puts into the record of
 * their own feed: the name, the start, the starter's name, the member count and who answers; or,
 * for someone who was removed from it, the less that `removedCard` puts there.
 *
 * Someone who was removed from the crawl may ask again. The server remembers the removal
 * (`crawl_past_members`), and until an admin lets them back in every request of theirs says so:
 * to the members `removedEarlier`, and to themselves that an admin answers, whatever the crawl's
 * "Who lets people in" says. Their card is not the one anyone gets: it repeats what their removal
 * told them and nothing of the crawl as it is (`removedCard`). That row is written and deleted with the crawl's row held, like a
 * waiting request, so what is read of it here is final.
 *
 * Nobody who asked is told anything newer of the crawl by how their request ends: the record
 * that says it was declined, or that the crawl ended, repeats the card their feed already holds
 * (`asAsked`), never the crawl's name, its starter's name or its member count of that moment. A
 * waiting person's card is written again, as the crawl is then, only when "Who lets people in"
 * changes; and not for someone who was removed earlier, because an admin answers them either
 * way. Only the record that lets a person in has the crawl as it is: they are a member by then.
 *
 * In the crawl's feed a request is for whoever may answer it, and the pull sends its record to
 * nobody else (`isForReader`). That is decided at each read, so when who may answer changes,
 * `showAgain` writes the waiting requests again: further on in the feed for someone who gained
 * the right, and after a gone for someone who lost it.
 */
@Injectable()
export class JoinRequests implements OnModuleInit {
  constructor(
    @Inject(Clock) private readonly clock: Clock,
    @Inject(FeedService) private readonly feeds: FeedService,
    @Inject(PersonEvents) private readonly events: PersonEvents,
  ) {}

  onModuleInit(): void {
    this.events.onNameChanged((tx, personId, name) => this.nameChanged(tx, personId, name));
  }

  /** The persons with a request in the crawl: the waiting ones, or the declined ones too. */
  async requesters(
    tx: EntityManager,
    crawlId: string,
    which: 'waiting' | 'all',
  ): Promise<string[]> {
    const rows: { person_id: string }[] = await tx.query(
      `SELECT person_id FROM join_requests
       WHERE crawl_id = $1 AND (status = 'waiting' OR $2::boolean)`,
      [crawlId, which === 'all'],
    );
    return rows.map((row) => row.person_id);
  }

  /** The ID of every request the person ever made, from their own feed. */
  async everAskedBy(tx: EntityManager, personId: string): Promise<string[]> {
    const rows: { record_id: string }[] = await tx.query(
      `SELECT DISTINCT record_id FROM person_changes WHERE person_id = $1 AND kind = $2`,
      [personId, KIND],
    );
    return rows.map((row) => row.record_id);
  }

  /**
   * The record the person's feed holds for the request now, unchanged: what a repeated ask is
   * answered with. A request with a row always has one.
   */
  async asItStands(tx: EntityManager, request: JoinRequest): Promise<MyJoinRequestRecord> {
    const rows: { record: MyJoinRequestRecord | null }[] = await tx.query(
      `SELECT record FROM person_changes
       WHERE person_id = $1 AND kind = $2 AND record_id = $3 ORDER BY seq DESC LIMIT 1`,
      [request.personId, KIND, request.id],
    );
    const record = rows[0]?.record;
    if (!record) throw new Error(`The request ${request.id} has a row and no record in its feed`);
    return record;
  }

  /**
   * A new waiting request: its row, its record in the crawl's feed and in the person's. The
   * caller holds the person's row and the crawl's, and has checked that the person may ask.
   */
  async open(
    tx: EntityManager,
    crawl: Crawl,
    person: { id: string; name: string },
    requestId: string,
  ): Promise<MyJoinRequestRecord> {
    const removed = await this.wasRemoved(tx, crawl.id, person.id);
    const request = tx.create(JoinRequest, {
      id: requestId,
      crawlId: crawl.id,
      personId: person.id,
      status: 'waiting',
      askedAt: this.clock.now(),
      answeredAt: null,
    });
    await tx.insert(JoinRequest, request);
    await this.feeds.appendToCrawl(tx, crawl.id, {
      kind: KIND,
      id: request.id,
      record: toCrawlJoinRequestRecord(request, person.name, removed),
    });
    const card = removed
      ? await this.removedCard(tx, crawl, person.id)
      : await this.card(tx, crawl);
    const record = toMyRecord(card, request, 'waiting', removed);
    await this.feeds.appendToPerson(tx, person.id, { kind: KIND, id: request.id, record });
    return record;
  }

  /** Deletes the person's own request, waiting or declined, with its gone changes. */
  async drop(tx: EntityManager, request: JoinRequest): Promise<void> {
    await tx.delete(JoinRequest, { id: request.id });
    if (request.status === 'waiting') {
      await this.feeds.appendToCrawl(tx, request.crawlId, {
        kind: KIND,
        id: request.id,
        record: null,
      });
    }
    await this.feeds.appendToPerson(tx, request.personId, {
      kind: KIND,
      id: request.id,
      record: null,
    });
  }

  /**
   * For a start, in the push: the person's waiting request goes, with gone in both feeds. Losing
   * a request costs one tap; a refused start would cost a crawl. The push holds the lock of the
   * crawl the request waits in (`CrawlLocks.lockCrawlsThatAreOn`).
   */
  async dropWaitingOf(tx: EntityManager, personId: string): Promise<void> {
    const request = await tx.findOneBy(JoinRequest, { personId, status: 'waiting' });
    if (request) await this.drop(tx, request);
  }

  /**
   * For "Delete my data": the person's own request in this crawl goes. The crawl's feed is told
   * of a waiting one; the person's own feed is not written, it goes with the person.
   */
  async dropOf(tx: EntityManager, crawlId: string, personId: string): Promise<void> {
    const request = await tx.findOneBy(JoinRequest, { crawlId, personId });
    if (!request) return;
    await tx.delete(JoinRequest, { id: request.id });
    if (request.status === 'waiting') {
      await this.feeds.appendToCrawl(tx, crawlId, { kind: KIND, id: request.id, record: null });
    }
  }

  /**
   * Lets the requester in: a plain member from now. Their feed gets the crawl's record first and
   * then the request's last record, so a device that reads `'let-in'` already has the crawl.
   * Someone who left and comes back is a member like any other, with a new `joinedAt`: their
   * record says they have not left, and they read the crawl's whole feed again, from where their
   * device stopped.
   *
   * When the requester is in another crawl that is on by now, nobody is let in: the request goes,
   * with gone in both feeds, and the answer is `'gone'`.
   *
   * The caller holds the requester's row: the new `crawl_members` row has a foreign key to it,
   * which the database reads with a lock of its own, and that must not be the first lock on a
   * person taken after a crawl's.
   */
  async letIn(tx: EntityManager, crawl: Crawl, request: JoinRequest): Promise<'done' | 'gone'> {
    const { personId } = request;
    const elsewhere: unknown[] = await tx.query(
      `SELECT 1 FROM crawl_members m JOIN crawls c ON c.id = m.crawl_id
       WHERE m.person_id = $1 AND c.ended_at IS NULL LIMIT 1`,
      [personId],
    );
    if (elsewhere.length > 0) {
      await this.drop(tx, request);
      return 'gone';
    }
    await tx.delete(JoinRequest, { id: request.id });
    // Someone who left, or was removed, and comes back: a person is in one of the two tables.
    // With the row goes "removed earlier": an admin let them back in.
    const removed = await this.wasRemoved(tx, crawl.id, personId);
    await tx.delete(CrawlPastMember, { crawlId: crawl.id, personId });
    const member = tx.create(CrawlMember, {
      crawlId: crawl.id,
      personId,
      isAdmin: false,
      joinedAt: this.clock.now(),
    });
    await tx.insert(CrawlMember, member);
    const person = await tx.findOneOrFail(Person, {
      where: { id: personId },
      select: { name: true },
    });
    await this.feeds.appendToCrawl(tx, crawl.id, {
      kind: 'member',
      id: personId,
      record: toMemberRecord(member, person),
    });
    await this.feeds.appendToCrawl(tx, crawl.id, { kind: KIND, id: request.id, record: null });
    // The starter is back: the crawl shows the name they have now again, as for any member.
    if (crawl.startedBy === personId && crawl.startedByName !== person.name) {
      crawl.startedByName = person.name;
      await tx.update(Crawl, { id: crawl.id }, { startedByName: person.name });
      await this.feeds.appendToCrawl(tx, crawl.id, {
        kind: 'crawl-details',
        id: crawl.id,
        record: toCrawlDetailsRecord(crawl, crawl.startedByName),
      });
    }
    // A member may answer the other requests when the crawl says so. Someone who was in the
    // crawl before reads its feed on from where they stopped, so the requests are written again.
    if (crawl.letsIn === 'members') await this.showAgain(tx, crawl, 'any-member', false);
    await this.feeds.appendToPerson(tx, personId, {
      kind: 'crawl',
      id: crawl.id,
      record: toMyCrawlRecord(crawl, null),
    });
    await this.feeds.appendToPerson(tx, personId, {
      kind: KIND,
      id: request.id,
      record: toMyRecord(await this.card(tx, crawl), request, 'let-in', removed),
    });
    return 'done';
  }

  /**
   * Declines: the row stays, as `'declined'`, until its person asks again or closes it. The
   * crawl's feed no longer has the request, and its person is told nothing more about the crawl:
   * the record repeats the card they hold.
   */
  async decline(tx: EntityManager, crawl: Crawl, request: JoinRequest): Promise<void> {
    await tx.update(
      JoinRequest,
      { id: request.id },
      { status: 'declined', answeredAt: this.clock.now() },
    );
    await this.feeds.appendToCrawl(tx, crawl.id, { kind: KIND, id: request.id, record: null });
    await this.feeds.appendToPerson(tx, request.personId, {
      kind: KIND,
      id: request.id,
      record: toMyRecord(
        await this.asAsked(tx, crawl, request),
        request,
        'declined',
        await this.wasRemoved(tx, crawl.id, request.personId),
      ),
    });
  }

  /**
   * "Who lets people in" changed: every waiting person's record is written again, with who
   * answers now. The caller holds every waiting requester's row.
   */
  async writeWaitingAgain(tx: EntityManager, crawl: Crawl): Promise<void> {
    const waiting = await this.of(tx, crawl.id, 'waiting');
    if (waiting.length === 0) return;
    const card = await this.card(tx, crawl);
    const removed = await this.removedFrom(tx, crawl.id);
    for (const request of waiting) {
      // Nothing changed for someone who was removed earlier: an admin answers them as before.
      if (removed.has(request.personId)) continue;
      await this.feeds.appendToPerson(tx, request.personId, {
        kind: KIND,
        id: request.id,
        record: toMyRecord(card, request, 'waiting', false),
      });
    }
  }

  /**
   * The crawl ends, or is deleted with its last member: no request of it stays. A waiting person
   * gets `'ended'` as the request's last record. A declined one just goes: it was answered, and
   * its person is not told that the crawl ended. The `'ended'` record repeats the card its
   * person holds: what the crawl was called and how many were in it at its end is not theirs to
   * have. The caller holds the row of everyone with a request.
   *
   * `tellCrawl` is false for a crawl that is deleted next: nobody is left to read its feed.
   */
  async endAll(tx: EntityManager, crawl: Crawl, tellCrawl: boolean): Promise<void> {
    const requests = await this.of(tx, crawl.id, 'all');
    if (requests.length === 0) return;
    const removed = await this.removedFrom(tx, crawl.id);
    await tx.delete(JoinRequest, { crawlId: crawl.id });
    for (const request of requests) {
      const waiting = request.status === 'waiting';
      if (waiting && tellCrawl) {
        await this.feeds.appendToCrawl(tx, crawl.id, { kind: KIND, id: request.id, record: null });
      }
      await this.feeds.appendToPerson(tx, request.personId, {
        kind: KIND,
        id: request.id,
        record: waiting
          ? toMyRecord(
              await this.asAsked(tx, crawl, request),
              request,
              'ended',
              removed.has(request.personId),
            )
          : null,
      });
    }
  }

  /**
   * Who may answer the crawl's requests changed, so the waiting ones are written to the crawl's
   * feed again. The pull sends a request's record only to someone who may answer it at that
   * moment, and a device reads a feed onwards:
   * - someone who gained the right has passed the records, and gets them here;
   * - someone who lost it must lose the rows they hold (`takeAway`): each request is first gone,
   *   for every reader, and then written again, for those who may still answer.
   *
   * `which` names the requests whose answerers changed: `'only-admins'` are those a member who
   * is no admin may not answer (all of them when the crawl says admins, else those of people
   * who were removed earlier) and `'any-member'` are the others, both as the crawl is now;
   * `'not-removed'` are those of people who were not removed earlier, whatever the crawl says
   * (the ones a change of "Who lets people in" moves); and an admin who leaves loses `'all'`.
   * The caller holds the crawl's row; no person's feed is written.
   */
  async showAgain(
    tx: EntityManager,
    crawl: Crawl,
    which: WhichRequests,
    takeAway: boolean,
  ): Promise<void> {
    const waiting: {
      id: string;
      person_id: string;
      asked_at: Date;
      name: string | null;
      removed: boolean;
    }[] = await tx.query(
      `SELECT r.id, r.person_id, r.asked_at, p.name,
              EXISTS (SELECT 1 FROM crawl_past_members g
                      WHERE g.crawl_id = r.crawl_id AND g.person_id = r.person_id
                        AND g.how = 'removed') AS removed
       FROM join_requests r JOIN persons p ON p.id = r.person_id
       WHERE r.crawl_id = $1 AND r.status = 'waiting'
       ORDER BY r.asked_at, r.id`,
      [crawl.id],
    );
    for (const request of waiting) {
      const onlyAdmins = crawl.letsIn === 'admins' || request.removed;
      const wanted =
        which === 'all' ||
        (which === 'not-removed' ? !request.removed : (which === 'only-admins') === onlyAdmins);
      if (!wanted) continue;
      if (takeAway) {
        await this.feeds.appendToCrawl(tx, crawl.id, { kind: KIND, id: request.id, record: null });
      }
      await this.feeds.appendToCrawl(tx, crawl.id, {
        kind: KIND,
        id: request.id,
        record: {
          id: request.id,
          crawlId: crawl.id,
          name: request.name ?? '',
          askedAt: request.asked_at.toISOString(),
          removedEarlier: request.removed,
        } satisfies CrawlJoinRequestRecord,
      });
    }
  }

  /**
   * The person's new name on their waiting request, in the crawl's feed. The push holds that
   * crawl's lock. The person's own record does not carry their name.
   */
  private async nameChanged(tx: EntityManager, personId: string, name: string): Promise<void> {
    const request = await tx.findOneBy(JoinRequest, { personId, status: 'waiting' });
    if (!request) return;
    await this.feeds.appendToCrawl(tx, request.crawlId, {
      kind: KIND,
      id: request.id,
      record: toCrawlJoinRequestRecord(
        request,
        name,
        await this.wasRemoved(tx, request.crawlId, personId),
      ),
    });
  }

  /**
   * Whether the person was removed from the crawl and has not been let back in since. The caller
   * holds the crawl's row.
   */
  wasRemoved(tx: EntityManager, crawlId: string, personId: string): Promise<boolean> {
    return tx.existsBy(CrawlPastMember, { crawlId, personId, how: 'removed' });
  }

  /**
   * What the person's feed says of the crawl now: the card they were given when they asked, or
   * when "Who lets people in" last changed. The record that ends a request repeats it, and never
   * has the crawl as it is at that moment.
   */
  private async asAsked(tx: EntityManager, crawl: Crawl, request: JoinRequest): Promise<Card> {
    const told = await this.asItStands(tx, request);
    return {
      crawlId: told.crawlId,
      code: told.code,
      crawlName: told.crawlName,
      crawlStartedAt: told.crawlStartedAt,
      // Not the name of a starter who has deleted their data since: no new record names them.
      startedByName: crawl.startedBy === null ? null : told.startedByName,
      memberCount: told.memberCount,
      answeredBy: told.answeredBy,
    };
  }

  /**
   * The card of someone who was removed from the crawl and asks again: what their removal told
   * them (the crawl's name as it was then, and its start), the code they asked with, and no more.
   * Not who started it, not how many are in it (0 here: "not told"), not the name it has now: the
   * look-up hides the crawl from them, and asking must not show it. An admin answers them.
   */
  private async removedCard(tx: EntityManager, crawl: Crawl, personId: string): Promise<Card> {
    const told = removalRecordSchema.safeParse(
      await this.feeds.latestOfPerson(tx, personId, 'removal', crawl.id),
    );
    return {
      crawlId: crawl.id,
      code: crawl.inviteCode ?? '',
      crawlName: told.success ? told.data.crawlName : null,
      // A crawl's start never changes.
      crawlStartedAt: crawl.startedAt.toISOString(),
      startedByName: null,
      memberCount: 0,
      answeredBy: 'admins',
    };
  }

  /** Everyone who was removed from the crawl and has not been let back in since. */
  private async removedFrom(tx: EntityManager, crawlId: string): Promise<Set<string>> {
    const rows = await tx.find(CrawlPastMember, {
      where: { crawlId, how: 'removed' },
      select: { personId: true },
    });
    return new Set(rows.map((row) => row.personId));
  }

  private of(tx: EntityManager, crawlId: string, which: 'waiting' | 'all'): Promise<JoinRequest[]> {
    return tx.find(JoinRequest, {
      where: which === 'all' ? { crawlId } : { crawlId, status: 'waiting' },
      order: { askedAt: 'ASC', id: 'ASC' },
    });
  }

  /**
   * All that a request's person gets of the crawl, as it is now, when they ask (unless they were
   * removed from it: `removedCard`), when they are let in, and when "Who lets people in" changes
   * while they wait. Who answers is the crawl's
   * "Who lets people in" here; `toMyRecord` says an admin for a person who was removed earlier.
   */
  private async card(tx: EntityManager, crawl: Crawl): Promise<Card> {
    const memberCount = await tx.countBy(CrawlMember, { crawlId: crawl.id });
    return {
      crawlId: crawl.id,
      // A request is asked for with the code, and only a crawl that is on has a card made.
      code: crawl.inviteCode ?? '',
      crawlName: crawl.name,
      crawlStartedAt: crawl.startedAt.toISOString(),
      // The name the crawl keeps for its starter: as it was when they went, if they have.
      startedByName: crawl.startedByName,
      memberCount,
      answeredBy: crawl.letsIn,
    };
  }
}

/** `removedEarlier`: only an admin answers this person, whatever the crawl says. */
function toMyRecord(
  card: Card,
  request: JoinRequest,
  status: JoinRequestStatus,
  removedEarlier: boolean,
): MyJoinRequestRecord {
  const answeredBy: LetsIn = removedEarlier ? 'admins' : card.answeredBy;
  return { id: request.id, ...card, answeredBy, status, askedAt: request.askedAt.toISOString() };
}

function toCrawlJoinRequestRecord(
  request: JoinRequest,
  name: string,
  removedEarlier: boolean,
): CrawlJoinRequestRecord {
  return {
    id: request.id,
    crawlId: request.crawlId,
    name,
    askedAt: request.askedAt.toISOString(),
    removedEarlier,
  };
}
