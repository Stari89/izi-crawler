import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Who left a crawl or was removed from it. A person has a row here or in `crawl_members`, never
 * in both: being let back in deletes this one. `feed_seq_at` is the crawl feed's last number when
 * they went: someone who left reads the crawl's feed up to it until the crawl ends.
 *
 * Both foreign keys are safe for the lock order (persons, then crawls): a row is inserted only by
 * a transaction that already holds its person's row and its crawl's, and no later statement
 * changes either column.
 *
 * Safe while the API of the version before still runs, in the moment between a deploy's migration
 * and its swap: that API never reads or writes this table, and its deletes cascade into it.
 */
export class PastMembers1798768800000 implements MigrationInterface {
  name = 'PastMembers1798768800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE crawl_past_members (
        crawl_id uuid NOT NULL REFERENCES crawls (id) ON DELETE CASCADE,
        person_id uuid NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
        how text NOT NULL,
        at timestamptz NOT NULL,
        feed_seq_at bigint NOT NULL,
        PRIMARY KEY (crawl_id, person_id),
        CONSTRAINT crawl_past_members_how CHECK (how IN ('left', 'removed'))
      )`);
    await queryRunner.query(
      'CREATE INDEX crawl_past_members_person_id ON crawl_past_members (person_id)',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE crawl_past_members');
  }
}
