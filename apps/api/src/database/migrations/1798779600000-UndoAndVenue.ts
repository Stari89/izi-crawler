import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Undoing a check-in and changing a stop's venue (feature 3).
 *
 * `check_ins.undone_at`: an undone check-in keeps its row. Its ID so stays taken for good: a
 * check-in sent with it is refused as one with any ID in use, and that answer never says that the
 * check-in was undone, to someone who left the crawl or was removed from it either. The crawl's
 * cap counts the row too, so a check-in made and undone over and over cannot grow the feed. An
 * undone check-in is in no stop and is sent to nobody again.
 *
 * `crawls.venue_change_records`: how many records the changes of venue wrote into the crawl's
 * feed (each writes the stop's check-ins again, and a new place when it makes one). The call
 * stops at `VENUE_CHANGE_RECORDS_MAX_PER_CRAWL`. The default is the one value an existing crawl
 * can have; it is no time.
 *
 * Safe while the API of the version before still runs, in the moment between a deploy's migration
 * and its swap: it writes neither column, and nothing is undone yet (the deploy stops that API
 * before this one starts, so the two never serve together). That holds only for that moment: an
 * API of the version before that is run again over check-ins that were undone (a rollback without
 * the dump) counts them as made, and writes them again, as if they were there, when their maker
 * deletes their data.
 */
export class UndoAndVenue1798779600000 implements MigrationInterface {
  name = 'UndoAndVenue1798779600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE check_ins ADD COLUMN undone_at timestamptz');
    await queryRunner.query(
      'ALTER TABLE crawls ADD COLUMN venue_change_records integer NOT NULL DEFAULT 0',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE crawls DROP COLUMN venue_change_records');
    await queryRunner.query('ALTER TABLE check_ins DROP COLUMN undone_at');
  }
}
