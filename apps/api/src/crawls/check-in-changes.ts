import type { PlaceInput } from '@izi-crawler/shared';
import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { apiError } from '../common/api-error.js';
import { Clock } from '../common/clock.js';
import type { Identity } from '../identity/token.service.js';
import { CheckIns } from './check-ins.js';
import { CrawlLocks, crawlEnded, crawlNotFound } from './crawl-locks.js';
import { CrawlMember } from './crawl-member.entity.js';

const uuidSchema = z.uuid();

const checkInGone = () => apiError(409, 'check_in_gone', 'This check-in is not there any more');

/**
 * What a member does to a check-in that was made: undoing one, and changing the venue of the stop
 * it is in. Each is a call on one crawl (`CrawlLocks.inCrawl`) with every check made under the
 * locks, and only for a crawl that is on: after the end nothing is undone or moved.
 *
 * Both write to the crawl's feed only, so they hold nobody's row but the caller's.
 *
 * The checks come in one order, that of `CrawlAdmins`: a caller who is not a member gets the 404
 * of a crawl that does not exist, before anything of the crawl is looked at (someone who left,
 * was removed, waits or was declined is no member); then the crawl must be on; then the check-in
 * must be there; then the right. So nobody without the right gets a 200, and what a refusal
 * tells, it tells a member, who has the crawl's feed. For a change of venue three more follow the
 * right: a call with nothing to do is answered 200 (it writes nothing, so no bound can be in its
 * way), then the crawl's bound on venue changes, and last a place that another crawl has.
 *
 * A check-in that is not there is one answer, `check_in_gone`, whatever the reason: it was
 * undone, the crawl never had it, another crawl has it, or the ID is no ID at all. So the answer
 * says nothing about another crawl's check-ins.
 */
@Injectable()
export class CheckInChanges {
  constructor(
    @Inject(CrawlLocks) private readonly locks: CrawlLocks,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(CheckIns) private readonly checkIns: CheckIns,
  ) {}

  /**
   * Undoes one check-in: the member who made it may, and any admin. The others of its stop stay,
   * and the stop lasts as long as one check-in is left in it. A second undo of the same check-in
   * is `check_in_gone`: it was done.
   */
  undo(identity: Identity, crawlId: string, checkInId: string): Promise<void> {
    const { personId } = identity;
    const readable = uuidSchema.safeParse(checkInId).success;
    return this.locks.inCrawl(
      identity,
      crawlId,
      () => Promise.resolve([]),
      async (tx, crawl) => {
        const caller = await tx.findOneBy(CrawlMember, { crawlId, personId });
        if (!caller) throw crawlNotFound();
        if (crawl.endedAt) throw crawlEnded();
        const checkIn = readable ? await this.checkIns.find(tx, crawl.id, checkInId) : undefined;
        if (!checkIn) throw checkInGone();
        if (!caller.isAdmin && checkIn.person_id !== personId) {
          throw apiError(403, 'not_yours', 'Only whoever checked in, or an admin, can undo it');
        }
        await this.checkIns.undo(tx, checkIn, this.clock.now());
      },
    );
  }

  /**
   * Changes the venue of the stop that holds this check-in now: the whole stop moves to the
   * place. The member who made the stop's first check-in may (the one who moved the crew there),
   * and any admin. The stop is worked out here, under the crawl's lock, so the call acts on the
   * stop as it is and judges the right by who is its first now: a check-in that arrived late may
   * have taken that place since the caller's device last looked.
   *
   * The place the stop already has changes nothing and is answered 200.
   */
  changeVenue(
    identity: Identity,
    crawlId: string,
    checkInId: string,
    place: PlaceInput,
  ): Promise<void> {
    const { personId } = identity;
    const readable = uuidSchema.safeParse(checkInId).success;
    return this.locks.inCrawl(
      identity,
      crawlId,
      () => Promise.resolve([]),
      async (tx, crawl) => {
        const caller = await tx.findOneBy(CrawlMember, { crawlId, personId });
        if (!caller) throw crawlNotFound();
        if (crawl.endedAt) throw crawlEnded();
        const stop = readable ? await this.checkIns.stopWith(tx, crawl.id, checkInId) : undefined;
        if (!stop) throw checkInGone();
        if (!caller.isAdmin && stop.checkIns[0]!.personId !== personId) {
          throw apiError(
            403,
            'not_yours',
            'Only whoever checked in first at this stop, or an admin, can change its venue',
          );
        }
        const came = await this.checkIns.moveStop(
          tx,
          crawl.id,
          stop,
          place,
          personId,
          this.clock.now(),
        );
        if (came === 'place-taken') {
          throw apiError(409, 'place_taken', 'This place cannot be used');
        }
        if (came === 'too-many-changes') {
          throw apiError(
            409,
            'too_many_changes',
            'The venues of this crawl were changed too many times',
          );
        }
      },
    );
  }
}
