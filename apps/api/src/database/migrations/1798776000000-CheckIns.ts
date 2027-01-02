import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Places and check-ins (feature 3). A place is a spot a crawl stopped at; a check-in says the
 * crew was at one, at a time. A stop is stored nowhere: it is worked out from the check-ins.
 *
 * Both IDs are made on a device, with no connection, and are unique over all crawls: a device
 * keeps the places and check-ins of all its crawls by ID alone.
 *
 * `check_ins.person_id` and `crawl_places.created_by` name a person and have no foreign key, as
 * `crawls.started_by` has none and for the same reason: later calls write these rows under the
 * crawl's lock for persons the transaction does not hold, and the database would read the
 * person's row for the key then, a person's lock after a crawl's. "Delete my data" sets both to
 * null itself.
 *
 * `same_as` and `same_as_check_in_id` are the merge mark of two places that are one; nothing
 * writes them yet. `accuracy_m` is what the device reported and is in no record.
 *
 * Safe while the API of the version before still runs, in the moment between a deploy's migration
 * and its swap: that API never reads or writes these tables, and its deletes of a crawl cascade
 * into them. That holds only for that moment: an API of the version before that is run again
 * over check-ins that are there (a rollback without the dump) deletes a person without making
 * their check-ins nobody's, and their ID and name stay in the rows and in the feed's records.
 */
export class CheckIns1798776000000 implements MigrationInterface {
  name = 'CheckIns1798776000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE crawl_places (
        id uuid PRIMARY KEY,
        crawl_id uuid NOT NULL REFERENCES crawls (id) ON DELETE CASCADE,
        name text NOT NULL,
        lat double precision,
        lng double precision,
        accuracy_m double precision,
        source text NOT NULL,
        source_id text,
        created_by uuid,
        created_at timestamptz NOT NULL,
        same_as uuid,
        same_as_check_in_id uuid,
        CONSTRAINT crawl_places_name CHECK (char_length(name) BETWEEN 1 AND 60),
        CONSTRAINT crawl_places_position CHECK (
          (lat IS NULL AND lng IS NULL AND accuracy_m IS NULL)
          OR (lat IS NOT NULL AND lng IS NOT NULL
              AND lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180)),
        CONSTRAINT crawl_places_accuracy CHECK (accuracy_m IS NULL OR accuracy_m >= 0)
      )`);
    await queryRunner.query('CREATE INDEX crawl_places_crawl_id ON crawl_places (crawl_id)');
    await queryRunner.query(`
      CREATE TABLE check_ins (
        id uuid PRIMARY KEY,
        crawl_id uuid NOT NULL REFERENCES crawls (id) ON DELETE CASCADE,
        place_id uuid NOT NULL REFERENCES crawl_places (id),
        person_id uuid,
        person_name text,
        happened_at timestamptz NOT NULL,
        after_id uuid,
        received_at timestamptz NOT NULL
      )`);
    await queryRunner.query(
      'CREATE INDEX check_ins_crawl_time ON check_ins (crawl_id, happened_at, id)',
    );
    await queryRunner.query('CREATE INDEX check_ins_place_id ON check_ins (place_id)');
    // For "Delete my data", which looks for every crawl the person checked in to.
    await queryRunner.query(
      'CREATE INDEX check_ins_person_id ON check_ins (person_id) WHERE person_id IS NOT NULL',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE check_ins');
    await queryRunner.query('DROP TABLE crawl_places');
  }
}
