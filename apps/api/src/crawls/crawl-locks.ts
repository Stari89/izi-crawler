import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { z } from 'zod';
import { apiError } from '../common/api-error.js';
import { TryAgain, retryTransaction } from '../common/retry-transaction.js';
import type { Identity } from '../identity/token.service.js';
import { Crawl } from './crawl.entity.js';

const uuidSchema = z.uuid();

export const crawlNotFound = () => apiError(404, 'crawl_not_found', 'No such crawl');
export const crawlEnded = () => apiError(409, 'crawl_ended', 'The crawl has ended');

/** Reads, with no lock, the persons whose rows a call on a crawl must hold. */
export type PersonsNeeded = (tx: EntityManager) => Promise<string[]>;

/**
 * The locks of the `crawls` module. The order is the same everywhere: the persons a transaction
 * needs, in ascending ID, and then crawls, in ascending ID.
 */
@Injectable()
export class CrawlLocks {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /**
   * Runs `work` in a transaction that holds the caller's row, the rows of the other persons the
   * call needs, and then the crawl's row. Every call on one crawl goes through here, and makes
   * all its checks inside `work`.
   *
   * `personsNeeded` names the persons whose feeds the call may write to; the caller is always
   * among them. It is read before the locks, with none held, and again once the crawl is locked:
   * from then on nobody can join or leave, so the second answer is final. When it names someone
   * the first did not, the transaction is rolled back and run again, at most three times in all;
   * then the call is answered 409 `try_again`. For a caller who is not a member it must answer
   * with nobody, so that a stranger who knows a crawl's ID cannot make a call lock its crew.
   *
   * A needed person whose row is gone (they deleted their data) is no error; the second answer
   * is compared with the rows that are held, and it starts over when it names someone who has a
   * row that is not held, so `work` never writes to such a person. The caller's own
   * missing row is 401 `token_invalid`, and a crawl with no row 404 `crawl_not_found`.
   */
  inCrawl<T>(
    identity: Identity,
    crawlId: string,
    personsNeeded: PersonsNeeded,
    work: (tx: EntityManager, crawl: Crawl) => Promise<T>,
  ): Promise<T> {
    if (!uuidSchema.safeParse(crawlId).success) return Promise.reject(crawlNotFound());
    const callerId = identity.personId;
    return retryTransaction(
      this.ds,
      async (tx) => {
        const needed = new Set([callerId, ...(await personsNeeded(tx))]);
        const locked: { id: string }[] = await tx.query(
          'SELECT id FROM persons WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
          [[...needed]],
        );
        if (!locked.some((person) => person.id === callerId)) {
          throw apiError(401, 'token_invalid', 'The access token is not valid');
        }
        const crawl = await tx.findOne(Crawl, {
          where: { id: crawlId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!crawl) throw crawlNotFound();
        // Compared with the rows that are held, not with the first answer: someone it named whose
        // row was gone at that moment is not held, should they be back by now.
        const held = new Set(locked.map((person) => person.id));
        const again = await personsNeeded(tx);
        const notHeld = again.filter((personId) => !held.has(personId));
        if (notHeld.length > 0) {
          // Someone with no row at all (they deleted their data) cannot be held and is no error.
          const there: unknown[] = await tx.query(
            'SELECT 1 FROM persons WHERE id = ANY($1::uuid[]) LIMIT 1',
            [notHeld],
          );
          if (there.length > 0) throw new TryAgain();
        }
        return work(tx, crawl);
      },
      (cause) => apiError(409, 'try_again', 'The crawl changed meanwhile. Try again', cause),
    );
  }

  /**
   * For the push, after it locked the person: locks, in ascending ID and in one statement,
   * - every crawl that is on and that the person is a member of or waits to be let into, and
   * - of the crawls the push's actions name (`crawlId` at the top of an action), those the person
   *   is a member of or left, ended ones too: something done in a crawl before its end, or
   *   before its maker left, is accepted whenever it arrives.
   *
   * While the person's row is held the crawls they are tied to do not change, so every crawl a
   * handler then writes to is either locked here or a row the transaction inserted itself: a new
   * name is written to the member record and to the waiting request, a start drops the waiting
   * request, and a check-in is written to the crawl it names. A crawl that is named and that the
   * person is a stranger to, waits for or was removed from is not locked: nobody can make a push
   * lock a crew's crawl by knowing its ID, and the handler refuses such an action without having
   * looked at the crawl. A crawl that a `start-crawl` of the same push names does not exist yet.
   *
   * A crawl that ended while this waited for its row stays locked until the transaction ends,
   * though it may no longer be one of these: harmless.
   *
   * **A later action that belongs to a crawl carries `crawlId` at its top** and is then locked
   * for here with no further change.
   */
  async lockCrawlsOfPush(
    tx: EntityManager,
    personId: string,
    namedCrawlIds: string[],
  ): Promise<void> {
    await tx.query(
      `SELECT c.id FROM crawls c
       WHERE (c.ended_at IS NULL
              AND (EXISTS (SELECT 1 FROM crawl_members m
                           WHERE m.crawl_id = c.id AND m.person_id = $1)
                   OR EXISTS (SELECT 1 FROM join_requests r
                              WHERE r.crawl_id = c.id AND r.person_id = $1
                                AND r.status = 'waiting')))
          OR (c.id = ANY($2::uuid[])
              AND (EXISTS (SELECT 1 FROM crawl_members m
                           WHERE m.crawl_id = c.id AND m.person_id = $1)
                   OR EXISTS (SELECT 1 FROM crawl_past_members p
                              WHERE p.crawl_id = c.id AND p.person_id = $1 AND p.how = 'left')))
       ORDER BY c.id FOR UPDATE OF c`,
      [personId, namedCrawlIds],
    );
  }

  /**
   * For "Delete my data", after it locked the person: locks every crawl the person is tied to
   * in any way (a member of it, its starter, with a request in it, waiting or declined, someone
   * who left it or was removed from it, or with a check-in in it), ended ones too, in ascending
   * ID, in one statement, and answers with their IDs in that order. A crawl the person ever asked to join
   * is among them, whatever became of the request: its feed holds their name in that request's
   * records, and the deletion takes it out (their own feed says which crawls those are).
   */
  async lockEveryCrawlOf(tx: EntityManager, personId: string): Promise<string[]> {
    const rows: { id: string }[] = await tx.query(
      `SELECT c.id FROM crawls c
       WHERE c.started_by = $1
          OR EXISTS (SELECT 1 FROM crawl_members m WHERE m.crawl_id = c.id AND m.person_id = $1)
          OR EXISTS (SELECT 1 FROM join_requests r WHERE r.crawl_id = c.id AND r.person_id = $1)
          OR EXISTS (SELECT 1 FROM crawl_past_members p
                     WHERE p.crawl_id = c.id AND p.person_id = $1)
          OR EXISTS (SELECT 1 FROM check_ins k WHERE k.crawl_id = c.id AND k.person_id = $1)
          OR c.id IN (SELECT (a.record->>'crawlId')::uuid FROM person_changes a
                      WHERE a.person_id = $1 AND a.kind = 'join-request'
                        AND a.record IS NOT NULL)
       ORDER BY c.id FOR UPDATE OF c`,
      [personId],
    );
    return rows.map((row) => row.id);
  }
}
