import {
  CHECK_INS_MAX_PER_CRAWL,
  type CheckInRecord,
  type PlaceInput,
  type PlaceRecord,
  type RefusalCode,
  type Stop,
  type StopCheckIn,
  VENUE_CHANGE_RECORDS_MAX_PER_CRAWL,
  compareCheckIns,
  stopOf,
  workOutStops,
} from '@izi-crawler/shared';
import { Inject, Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { FeedService } from '../feeds/feed.service.js';

type PlaceRow = {
  id: string;
  crawl_id: string;
  name: string;
  lat: number | null;
  lng: number | null;
  source: string;
  source_id: string | null;
  same_as: string | null;
  same_as_check_in_id: string | null;
};

export type CheckInRow = {
  id: string;
  crawl_id: string;
  place_id: string;
  person_id: string | null;
  person_name: string | null;
  happened_at: Date;
};

const PLACE_COLUMNS =
  'id, crawl_id, name, lat, lng, source, source_id, same_as, same_as_check_in_id';
const CHECK_IN_COLUMNS = 'id, crawl_id, place_id, person_id, person_name, happened_at';

/** What a device sent of one check-in, with its time as the server counts it. */
export type NewCheckIn = {
  checkInId: string;
  place: PlaceInput;
  after: string | null;
  happenedAt: Date;
};

/** A check-in that is there (not undone), as the stops are worked out from it. */
export type CheckInInStop = StopCheckIn & { row: CheckInRow };

/** What a change of venue came to. Only `'moved'` wrote anything. */
export type VenueChange = 'moved' | 'nothing-to-do' | 'place-taken' | 'too-many-changes';

export type CheckInOutcome =
  | { status: 'accepted' }
  | { status: 'refused'; code: Extract<RefusalCode, 'crawl_full' | 'invalid_action'> };

/**
 * A crawl's places and check-ins: what other calls do to them inside their own transaction. It
 * takes no lock. Every method's caller holds the crawl's row, and everything it appends goes to
 * that crawl's feed only, so no person's row is needed.
 *
 * Every ID it writes into a record comes from a row, never from what a device sent: a UUID typed
 * in capitals is the same row and must not become a second spelling in a feed.
 *
 * **An undone check-in keeps its row** (`undone_at`), and is there for two things only: its ID
 * stays taken, so the answer to a check-in sent with a known ID never says that one was undone;
 * and the crawl's cap counts it. Everything else that reads a crawl's check-ins asks for those
 * that are not undone.
 */
@Injectable()
export class CheckIns {
  constructor(@Inject(FeedService) private readonly feeds: FeedService) {}

  /**
   * Writes one check-in, and its place when the crawl does not have it yet: the rows, then the
   * crawl's feed (`place` if it is new, then `check-in`).
   *
   * - The crawl takes `CHECK_INS_MAX_PER_CRAWL` check-ins and no more: then `crawl_full`, looked at
   *   after the IDs. Undone ones count: the cap is on the check-ins ever made, so making and
   *   undoing one over and over does not grow the feed without end.
   * - A place the crawl has already, by its ID, is used as it is and the copy that was sent is
   *   ignored: the first writer of a place wins.
   * - A check-in ID that is in use, and a place ID that another crawl has, are `invalid_action`.
   *   An undone check-in's ID is in use like any other, for good. Both IDs are unique over all
   *   crawls, and are settled by the insert itself (`ON CONFLICT`),
   *   so two pushes that come with one ID at the same moment get one row and one refusal, not an
   *   error. (An insert that meets the same ID not yet committed by a push into another crawl
   *   waits for it. Two pushes of changed apps that each send the other's IDs, crossed, can so
   *   end in a deadlock, which the push's retry takes; no app of ours makes one.)
   *
   * A second check-in by one person in one stop is not refused: two made with no connection are
   * both facts.
   */
  async add(
    tx: EntityManager,
    crawlId: string,
    personId: string,
    now: Date,
    sent: NewCheckIn,
  ): Promise<CheckInOutcome> {
    // Undone ones too: an undone check-in's ID stays taken.
    const taken: unknown[] = await tx.query('SELECT 1 FROM check_ins WHERE id = $1', [
      sent.checkInId,
    ]);
    if (taken.length > 0) return refused('invalid_action');

    let place = await this.placeById(tx, sent.place.id);
    if (place && place.crawl_id !== crawlId) return refused('invalid_action');
    // Only now, after the IDs: someone who left may be told `crawl_full`, and asking should cost
    // them a check-in the crew sees. Asked first, an ID of their own old check-in would ask for
    // nothing. (Two people together still can: one holds an ID in a push that is not committed
    // yet, and the other's insert below then loses to it.)
    // Every check-in the crawl ever took, undone ones too.
    const counted: { count: string }[] = await tx.query(
      'SELECT count(*) AS count FROM check_ins WHERE crawl_id = $1',
      [crawlId],
    );
    if (Number(counted[0]!.count) >= CHECK_INS_MAX_PER_CRAWL) return refused('crawl_full');
    const isNewPlace = !place;
    if (!place) {
      const { id, name, lat, lng, accuracyM } = sent.place;
      const inserted: PlaceRow[] = await tx.query(
        `INSERT INTO crawl_places
           (id, crawl_id, name, lat, lng, accuracy_m, source, created_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'user', $7, $8)
         ON CONFLICT (id) DO NOTHING
         RETURNING ${PLACE_COLUMNS}`,
        [id, crawlId, name, lat, lng, accuracyM, personId, now],
      );
      // Another crawl got this ID between the look and the insert.
      if (inserted.length === 0) return refused('invalid_action');
      place = inserted[0]!;
    }

    const persons: { name: string | null }[] = await tx.query(
      'SELECT name FROM persons WHERE id = $1',
      [personId],
    );
    const inserted: CheckInRow[] = await tx.query(
      `INSERT INTO check_ins
         (id, crawl_id, place_id, person_id, person_name, happened_at, after_id, received_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO NOTHING
       RETURNING ${CHECK_IN_COLUMNS}`,
      [
        sent.checkInId,
        crawlId,
        place.id,
        personId,
        persons[0]?.name ?? null,
        sent.happenedAt,
        sent.after,
        now,
      ],
    );
    if (inserted.length === 0) {
      // A refused action leaves nothing behind: not the place it brought either.
      if (isNewPlace) await tx.query('DELETE FROM crawl_places WHERE id = $1', [place.id]);
      return refused('invalid_action');
    }

    if (isNewPlace) {
      await this.feeds.appendToCrawl(tx, crawlId, {
        kind: 'place',
        id: place.id,
        record: toPlaceRecord(place),
      });
    }
    await this.appendCheckIn(tx, inserted[0]!);
    return { status: 'accepted' };
  }

  /**
   * "Delete my data": what the person checked in stays in the crawl, under nobody's name. The
   * stops, their times and their places are the crawl's; who made them goes.
   *
   * - The `check-in` records the feed already holds for the person lose the person's ID and name,
   *   in place, those of check-ins undone since too: a feed keeps its history, and whoever may
   *   read it reads it again from its start. They are found by the person's ID in the record,
   *   not by the check-in's ID, which a device chose.
   * - The check-in rows are made nobody's, undone ones too, and each that is still there is
   *   appended once more, so a device that had the name loses it. An undone one is not: its last
   *   change said it is gone, and no device has it.
   * - The places the person made no longer say who made them (that is in no record).
   *
   * In an ended crawl too. The caller holds the crawl's row (`CrawlLocks.lockEveryCrawlOf` takes
   * every crawl that has a check-in of the person).
   */
  async forget(tx: EntityManager, crawlId: string, personId: string): Promise<void> {
    await this.feeds.blankByPersonInCrawl(tx, crawlId, 'check-in', 'personId', personId, [
      'personId',
      'name',
    ]);
    await tx.query(
      'UPDATE crawl_places SET created_by = NULL WHERE crawl_id = $1 AND created_by = $2',
      [crawlId, personId],
    );
    const theirs: CheckInRow[] = await tx.query(
      `SELECT ${CHECK_IN_COLUMNS} FROM check_ins
       WHERE crawl_id = $1 AND person_id = $2 AND undone_at IS NULL ORDER BY happened_at, id`,
      [crawlId, personId],
    );
    await tx.query(
      `UPDATE check_ins SET person_id = NULL, person_name = NULL
       WHERE crawl_id = $1 AND person_id = $2`,
      [crawlId, personId],
    );
    for (const row of theirs) {
      await this.appendCheckIn(tx, { ...row, person_id: null, person_name: null });
    }
  }

  /** The crawl's check-in with this ID, unless it was undone. */
  async find(
    tx: EntityManager,
    crawlId: string,
    checkInId: string,
  ): Promise<CheckInRow | undefined> {
    const rows: CheckInRow[] = await tx.query(
      `SELECT ${CHECK_IN_COLUMNS} FROM check_ins
       WHERE id = $1 AND crawl_id = $2 AND undone_at IS NULL`,
      [checkInId, crawlId],
    );
    return rows[0];
  }

  /**
   * Undoes a check-in that is there: it is marked, never deleted (see the class), and the crawl's
   * feed says it is gone. A stop with no check-in left is not a stop any more, and a stop whose
   * first check-in is undone goes on with the next one as its first: nothing is written for
   * either, because every reader works the stops out from the check-ins it has.
   */
  async undo(tx: EntityManager, checkIn: CheckInRow, now: Date): Promise<void> {
    await tx.query('UPDATE check_ins SET undone_at = $2 WHERE id = $1 AND undone_at IS NULL', [
      checkIn.id,
      now,
    ]);
    await this.feeds.appendToCrawl(tx, checkIn.crawl_id, {
      kind: 'check-in',
      id: checkIn.id,
      record: null,
    });
  }

  /**
   * The stop that holds this check-in now, worked out from the crawl's check-ins that are there.
   * The caller holds the crawl's row, so this is the stop as it is, whatever a device last saw.
   */
  async stopWith(
    tx: EntityManager,
    crawlId: string,
    checkInId: string,
  ): Promise<Stop<CheckInInStop> | undefined> {
    const rows: CheckInRow[] = await tx.query(
      `SELECT ${CHECK_IN_COLUMNS} FROM check_ins WHERE crawl_id = $1 AND undone_at IS NULL`,
      [crawlId],
    );
    const places: { id: string; same_as: string | null }[] = await tx.query(
      'SELECT id, same_as FROM crawl_places WHERE crawl_id = $1',
      [crawlId],
    );
    const stops = workOutStops(
      rows.map((row) => ({
        id: row.id,
        placeId: row.place_id,
        personId: row.person_id,
        happenedAt: row.happened_at.toISOString(),
        row,
      })),
      places.map((place) => ({ id: place.id, sameAs: place.same_as })),
    );
    return stopOf(stops, checkInId);
  }

  /**
   * Moves a stop, as a whole, to another place: one the crawl has (by the ID that was sent; the
   * copy is ignored, as in a check-in) or a new one. Every check-in of the stop that is at the
   * stop's own place gets the new place, and its record is written again, after the `place`
   * record when the place is new.
   *
   * - A new place takes the position of the place the stop was at, and that place's accuracy:
   *   whoever corrects a name an hour later stands somewhere else, so what was sent is not used.
   * - The place the stop is at already: `'nothing-to-do'`.
   * - The records all changes of venue write into one crawl's feed are counted on the crawl's
   *   row; a change that would pass `VENUE_CHANGE_RECORDS_MAX_PER_CRAWL` writes nothing:
   *   `'too-many-changes'`. Without it, moving a stop to and fro would grow the feed without end.
   * - A place ID that another crawl has cannot be used: `'place-taken'`, by the look or by the
   *   insert that loses to it, and either way only after the bound.
   *
   * The place the stop leaves stays: a place is never gone. So a stop moved to the place of the
   * stop next to it is one stop with it from then on, and nothing remembers that they were two;
   * and a check-in that arrives later for the place the stop left is a stop there again.
   *
   * Once places can be merged (the `same_as` mark, a later slice), a stop can hold check-ins at
   * a place merged into its own. Those do not move here, and a stop that holds only such
   * check-ins is answered `'nothing-to-do'` though nothing moved: that slice says what becomes
   * of both.
   */
  async moveStop(
    tx: EntityManager,
    crawlId: string,
    stop: Stop<CheckInInStop>,
    sent: PlaceInput,
    personId: string,
    now: Date,
  ): Promise<VenueChange> {
    const found = await this.placeById(tx, sent.id);
    // The crawl's own place with this ID, if it has one.
    let place = found?.crawl_id === crawlId ? found : undefined;
    if (place && place.id === stop.placeId) return 'nothing-to-do';
    const moving = stop.checkIns
      .filter((one) => one.placeId === stop.placeId)
      .sort(compareCheckIns);
    if (moving.length === 0) return 'nothing-to-do';

    // The bound comes before the look at other crawls, and a place of another crawl counts as
    // the new place it was sent as. Asked the other way round, a crawl whose bound is reached
    // would answer "taken" or "too many" for any place ID it does not have, for nothing and for
    // ever. (With room left, "taken" still says that an ID is in use somewhere, as a check-in's
    // `invalid_action` does: known, #118.)
    const records = moving.length + (place ? 0 : 1);
    const counted: { venue_change_records: number }[] = await tx.query(
      'SELECT venue_change_records FROM crawls WHERE id = $1',
      [crawlId],
    );
    if (counted[0]!.venue_change_records + records > VENUE_CHANGE_RECORDS_MAX_PER_CRAWL) {
      return 'too-many-changes';
    }
    if (found && !place) return 'place-taken';

    if (!place) {
      const inserted: PlaceRow[] = await tx.query(
        `INSERT INTO crawl_places
           (id, crawl_id, name, lat, lng, accuracy_m, source, created_by, created_at)
         SELECT $1, $2, $3, was.lat, was.lng, was.accuracy_m, 'user', $4, $5
         FROM crawl_places was WHERE was.id = $6
         ON CONFLICT (id) DO NOTHING
         RETURNING ${PLACE_COLUMNS}`,
        [sent.id, crawlId, sent.name, personId, now, stop.placeId],
      );
      // Another crawl got this ID between the look and the insert.
      if (inserted.length === 0) return 'place-taken';
      place = inserted[0]!;
      await this.feeds.appendToCrawl(tx, crawlId, {
        kind: 'place',
        id: place.id,
        record: toPlaceRecord(place),
      });
    }
    await tx.query('UPDATE check_ins SET place_id = $1 WHERE id = ANY($2::uuid[])', [
      place.id,
      moving.map((one) => one.id),
    ]);
    for (const one of moving) await this.appendCheckIn(tx, { ...one.row, place_id: place.id });
    await tx.query(
      'UPDATE crawls SET venue_change_records = venue_change_records + $2 WHERE id = $1',
      [crawlId, records],
    );
    return 'moved';
  }

  private async placeById(tx: EntityManager, placeId: string): Promise<PlaceRow | undefined> {
    const rows: PlaceRow[] = await tx.query(
      `SELECT ${PLACE_COLUMNS} FROM crawl_places WHERE id = $1`,
      [placeId],
    );
    return rows[0];
  }

  private appendCheckIn(tx: EntityManager, row: CheckInRow): Promise<number> {
    return this.feeds.appendToCrawl(tx, row.crawl_id, {
      kind: 'check-in',
      id: row.id,
      record: toCheckInRecord(row),
    });
  }
}

function refused(code: 'crawl_full' | 'invalid_action'): CheckInOutcome {
  return { status: 'refused', code };
}

/** A place as the crawl's feed has it. The accuracy and who made it are in no record. */
export function toPlaceRecord(row: PlaceRow): PlaceRecord {
  return {
    id: row.id,
    crawlId: row.crawl_id,
    name: row.name,
    lat: row.lat,
    lng: row.lng,
    source: row.source,
    sourceId: row.source_id,
    sameAs: row.same_as,
    sameAsCheckInId: row.same_as_check_in_id,
  };
}

/** A check-in as the crawl's feed has it. What its device knew (`after_id`) is in no record. */
export function toCheckInRecord(row: CheckInRow): CheckInRecord {
  return {
    id: row.id,
    crawlId: row.crawl_id,
    placeId: row.place_id,
    personId: row.person_id,
    name: row.person_name,
    happenedAt: row.happened_at.toISOString(),
  };
}
