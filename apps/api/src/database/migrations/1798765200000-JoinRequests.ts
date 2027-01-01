import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Requests to join a crawl. A person has one waiting request at most, which the API checks under
 * the person's lock; the partial unique index is the database's own net under that check.
 *
 * Both foreign keys are safe for the lock order (persons, then crawls): a row is inserted only by
 * a transaction that already holds its person's row and its crawl's, and no later statement
 * changes either column.
 */
export class JoinRequests1798765200000 implements MigrationInterface {
  name = 'JoinRequests1798765200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE join_requests (
        id uuid PRIMARY KEY,
        crawl_id uuid NOT NULL REFERENCES crawls (id) ON DELETE CASCADE,
        person_id uuid NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
        status text NOT NULL,
        asked_at timestamptz NOT NULL,
        answered_at timestamptz,
        CONSTRAINT join_requests_status CHECK (status IN ('waiting', 'declined'))
      )`);
    await queryRunner.query(
      'CREATE UNIQUE INDEX join_requests_crawl_person ON join_requests (crawl_id, person_id)',
    );
    await queryRunner.query('CREATE INDEX join_requests_person_id ON join_requests (person_id)');
    await queryRunner.query(`
      CREATE UNIQUE INDEX join_requests_one_waiting ON join_requests (person_id)
      WHERE status = 'waiting'`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE join_requests');
  }
}
