import {
  type AskToJoinRequest,
  JOIN_REQUESTS_WAITING_MAX,
  type JoinAnswer,
  type MyJoinRequestRecord,
} from '@izi-crawler/shared';
import { HttpException, Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { z } from 'zod';
import { apiError } from '../common/api-error.js';
import { retryTransaction } from '../common/retry-transaction.js';
import { Person } from '../identity/person.entity.js';
import type { Identity } from '../identity/token.service.js';
import { CrawlLocks, crawlEnded, crawlNotFound } from './crawl-locks.js';
import { CrawlMember } from './crawl-member.entity.js';
import { inviteNotFound, InvitesService } from './invites.service.js';
import { JoinRequest } from './join-request.entity.js';
import type { Crawl } from './crawl.entity.js';
import { JoinRequests } from './join-requests.js';

const uuidSchema = z.uuid();

const requestIdTaken = () => apiError(400, 'invalid_request', 'This request ID cannot be used');

/** The primary key of `join_requests` refused the row: the request ID is another request's. */
function isRequestIdTaken(error: unknown): boolean {
  type Coded = { code?: unknown; constraint?: unknown };
  const outer = ((error as Coded | null) ?? {}) as Coded & { driverError?: Coded | null };
  return [outer, outer.driverError ?? {}].some(
    (one) => one.code === '23505' && one.constraint === 'join_requests_pkey',
  );
}

const requestGone = () =>
  apiError(409, 'request_gone', 'This request was answered or cancelled already');

/**
 * Asking to join a crawl, cancelling the request, and answering one. Nobody joins straight from
 * an invite: a request waits until someone who may answer lets the person in or declines.
 *
 * Every call locks the persons whose feeds it writes to, in ascending ID, and then the crawl
 * (`CrawlLocks.inCrawl`), and makes its checks with those held.
 */
@Injectable()
export class JoinRequestsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @Inject(CrawlLocks) private readonly locks: CrawlLocks,
    @Inject(InvitesService) private readonly invites: InvitesService,
    @Inject(JoinRequests) private readonly requests: JoinRequests,
  ) {}

  /**
   * Asks to join the crawl that has this code. The answer is the record of the person's own
   * feed: all that they get of the crawl until they are let in.
   *
   * The crawl is found by its code before any transaction, under the limit on wrong codes that
   * the look-up has too: the two share one count. Then, with the person and the crawl locked, the
   * crawl must still be on and still have the code (else 404 `invite_not_found`, and no miss;
   * but the try of someone who was removed from the crawl stays counted whatever follows).
   *
   * Safe to send twice: the same `requestId` again, or a second ask while one waits in this
   * crawl, is answered with the request as it stands. A person has one waiting request, and none
   * while they are in a crawl that is on. A declined request of theirs is replaced by the new one.
   *
   * Someone who was removed from the crawl may ask again, and the look-up shows them nothing of
   * it. So this call must not be a second look-up for them. It leaves, or finds, a request of
   * theirs that waits in this crawl, in front of the admins, with a card that says no more than
   * their removal did (`JoinRequests.open`); or it answers exactly as for a code no crawl has,
   * whatever the refusal would have been for anyone else (in another crawl, waiting elsewhere,
   * too many waiting, the request ID taken), and whatever request of their own the ID names
   * (`asRemoved`). Every try of theirs stays counted, as a wrong code is (`findByCode`). Only
   * 409 `try_again` reaches them as it is: it comes from a crew that changed under the call three
   * times over, which they cannot bring about, and asking once more is what helps.
   */
  async ask(identity: Identity, body: AskToJoinRequest): Promise<MyJoinRequestRecord> {
    const found = await this.invites.findByCode(identity, body.code, { removed: 'found' });
    return this.inCrawlWithCode(identity, found.id, body);
  }

  private async inCrawlWithCode(
    identity: Identity,
    crawlId: string,
    body: AskToJoinRequest,
  ): Promise<MyJoinRequestRecord> {
    const { personId } = identity;
    try {
      return await this.askLocked(identity, crawlId, body, personId);
    } catch (error) {
      // The crawl was deleted after its code found it: to the asker that is a code no crawl has.
      if (isCrawlNotFound(error)) throw inviteNotFound();
      // Another person asked with the same request ID at the same moment, and was first.
      if (isRequestIdTaken(error)) throw requestIdTaken();
      throw error;
    }
  }

  private askLocked(
    identity: Identity,
    crawlId: string,
    body: AskToJoinRequest,
    personId: string,
  ): Promise<MyJoinRequestRecord> {
    return this.locks.inCrawl(
      identity,
      crawlId,
      () => Promise.resolve([]),
      async (tx, crawl) => {
        if (crawl.endedAt || crawl.inviteCode !== body.code) throw inviteNotFound();
        // Read under the crawl's lock, so it is final: a removal and a let-in hold it too.
        if (await this.requests.wasRemoved(tx, crawl.id, personId)) {
          return this.asRemoved(() => this.askChecked(tx, crawl, body, personId), crawl.id);
        }
        return this.askChecked(tx, crawl, body, personId);
      },
    );
  }

  /**
   * The ask of someone who was removed from this crawl: a request of theirs that waits here, or
   * the answer a code no crawl has gets. A refusal would say that the crawl is on without a
   * request in front of its admins; so would an answer with a request of theirs that does not
   * wait here (one of another crawl, or a declined one, named by its ID).
   */
  private async asRemoved(
    ask: () => Promise<MyJoinRequestRecord>,
    crawlId: string,
  ): Promise<MyJoinRequestRecord> {
    let record: MyJoinRequestRecord;
    try {
      record = await ask();
    } catch (error) {
      if (isRefusal(error) || isRequestIdTaken(error)) throw inviteNotFound();
      throw error;
    }
    if (record.crawlId !== crawlId || record.status !== 'waiting') throw inviteNotFound();
    return record;
  }

  /** The checks of an ask and the new request. The caller holds the person and the crawl. */
  private async askChecked(
    tx: EntityManager,
    crawl: Crawl,
    body: AskToJoinRequest,
    personId: string,
  ): Promise<MyJoinRequestRecord> {
    const same = await tx.findOneBy(JoinRequest, { id: body.requestId });
    if (same && same.personId !== personId) {
      throw requestIdTaken();
    }
    const person = await tx.findOneOrFail(Person, {
      where: { id: personId },
      select: { id: true, name: true },
    });
    if (person.name === null) {
      throw apiError(409, 'name_required', 'Give your name before you ask to join');
    }
    const member: unknown[] = await tx.query(
      `SELECT 1 FROM crawl_members m JOIN crawls c ON c.id = m.crawl_id
       WHERE m.person_id = $1 AND c.ended_at IS NULL LIMIT 1`,
      [personId],
    );
    if (member.length > 0) {
      throw apiError(409, 'already_in_crawl', 'You are already in a crawl');
    }
    if (same) return this.requests.asItStands(tx, same);

    const mine = await tx.find(JoinRequest, { where: { personId } });
    const waiting = mine.find((request) => request.status === 'waiting');
    if (waiting) {
      if (waiting.crawlId === crawl.id) return this.requests.asItStands(tx, waiting);
      throw apiError(409, 'request_open', 'You asked to join another crawl. Cancel that first');
    }
    const inCrawl = await tx.countBy(JoinRequest, { crawlId: crawl.id, status: 'waiting' });
    if (inCrawl >= JOIN_REQUESTS_WAITING_MAX) {
      throw apiError(409, 'requests_full', 'Too many people are waiting to join this crawl');
    }
    // Asking again: a declined request, in this crawl or another, goes. It is in no crawl's
    // feed, so the person's lock is all it needs.
    for (const declined of mine) await this.requests.drop(tx, declined);
    return this.requests.open(tx, crawl, { id: person.id, name: person.name }, body.requestId);
  }

  /**
   * Cancels the caller's own waiting request, or closes their declined one. A request that is
   * not there (answered, cancelled, ended with its crawl, never made, or another person's) is
   * done: the call is safe to send twice, and says nothing about anyone else's request.
   */
  async cancel(identity: Identity, requestId: string): Promise<void> {
    if (!uuidSchema.safeParse(requestId).success) return;
    const { personId } = identity;
    // Read with no lock, to know which crawl to lock. It is read again once the locks are held.
    const seen = await this.ds.manager.findOneBy(JoinRequest, { id: requestId, personId });
    if (!seen) return;
    if (seen.status === 'declined') {
      // A declined request never waits again, and it is in no crawl's feed: the person's lock.
      await retryTransaction(
        this.ds,
        async (tx) => {
          const locked: unknown[] = await tx.query(
            'SELECT id FROM persons WHERE id = $1 FOR UPDATE',
            [personId],
          );
          if (locked.length === 0) {
            throw apiError(401, 'token_invalid', 'The access token is not valid');
          }
          await this.dropLocked(tx, requestId, personId);
        },
        (cause) => apiError(409, 'try_again', 'Something changed meanwhile. Try again', cause),
      );
      return;
    }
    try {
      await this.locks.inCrawl(
        identity,
        seen.crawlId,
        () => Promise.resolve([]),
        (tx, crawl) => this.dropLocked(tx, requestId, personId, crawl.id),
      );
    } catch (error) {
      // The crawl was deleted meanwhile, and the request with it.
      if (!isCrawlNotFound(error)) throw error;
    }
  }

  /**
   * Lets the requester in or declines. The first answer counts: a request that does not wait any
   * more is 409 `request_gone`. An admin may answer, and any member when the crawl says so;
   * but the request of someone who was removed from this crawl earlier is an admin's to answer,
   * whatever the crawl says.
   *
   * The call writes to the requester's feed, so it holds the requester's row; for a caller who is
   * not a member it holds nobody's but the caller's, and answers 404 before anything else.
   */
  async answer(
    identity: Identity,
    crawlId: string,
    requestId: string,
    answer: JoinAnswer,
  ): Promise<void> {
    const { personId } = identity;
    const readable = uuidSchema.safeParse(requestId).success;
    const outcome = await this.locks.inCrawl(
      identity,
      crawlId,
      async (tx) => {
        if (!readable) return [];
        const rows: { person_id: string }[] = await tx.query(
          `SELECT r.person_id FROM join_requests r
           WHERE r.id = $1 AND r.crawl_id = $2
             AND EXISTS (SELECT 1 FROM crawl_members m
                         WHERE m.crawl_id = r.crawl_id AND m.person_id = $3)`,
          [requestId, crawlId, personId],
        );
        return rows.map((row) => row.person_id);
      },
      async (tx, crawl) => {
        const caller = await tx.findOneBy(CrawlMember, { crawlId, personId });
        if (!caller) throw crawlNotFound();
        if (crawl.endedAt) throw crawlEnded();
        const request = readable
          ? await tx.findOneBy(JoinRequest, { id: requestId, crawlId, status: 'waiting' })
          : null;
        if (!request) throw requestGone();
        const anyMember =
          crawl.letsIn === 'members' &&
          !(await this.requests.wasRemoved(tx, crawlId, request.personId));
        if (!caller.isAdmin && !anyMember) {
          throw apiError(403, 'not_admin', 'Only an admin can answer this request');
        }
        if (answer === 'decline') {
          await this.requests.decline(tx, crawl, request);
          return 'done';
        }
        return this.requests.letIn(tx, crawl, request);
      },
    );
    // The request was deleted, and that is committed: the requester is in another crawl by now.
    if (outcome === 'gone') throw requestGone();
  }

  /**
   * Drops the caller's request if it is still there. A waiting one is dropped only under the lock
   * of its own crawl: `lockedCrawlId` is the crawl the caller holds, if any. (The same ID could
   * have been cancelled and asked again in another crawl since it was read with no lock; that
   * one is left alone, and the device's next cancel finds it.)
   */
  private async dropLocked(
    tx: EntityManager,
    requestId: string,
    personId: string,
    lockedCrawlId?: string,
  ): Promise<void> {
    const request = await tx.findOneBy(JoinRequest, { id: requestId, personId });
    if (!request) return;
    if (request.status === 'waiting' && request.crawlId !== lockedCrawlId) return;
    await this.requests.drop(tx, request);
  }
}

/** An answer that says the ask was understood and not done: every 4xx but the token's 401. */
function isRefusal(error: unknown): boolean {
  if (!(error instanceof HttpException)) return false;
  const status = error.getStatus();
  return status >= 400 && status < 500 && status !== 401;
}

function isCrawlNotFound(error: unknown): boolean {
  if (!(error instanceof HttpException)) return false;
  const response = error.getResponse();
  return (
    typeof response === 'object' && (response as { code?: unknown }).code === 'crawl_not_found'
  );
}
