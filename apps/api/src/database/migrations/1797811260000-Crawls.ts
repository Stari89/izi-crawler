import type { MigrationInterface, QueryRunner } from 'typeorm';

export class Crawls1797811260000 implements MigrationInterface {
  name = 'Crawls1797811260000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE crawls (
        id uuid PRIMARY KEY,
        name text,
        started_at timestamptz NOT NULL,
        ended_at timestamptz,
        feed_seq bigint NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL
      )`);
    await queryRunner.query(`
      CREATE TABLE crawl_members (
        crawl_id uuid NOT NULL REFERENCES crawls (id) ON DELETE CASCADE,
        person_id uuid NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
        is_admin boolean NOT NULL,
        joined_at timestamptz NOT NULL,
        PRIMARY KEY (crawl_id, person_id)
      )`);
    await queryRunner.query('CREATE INDEX crawl_members_person_id ON crawl_members (person_id)');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE crawl_members');
    await queryRunner.query('DROP TABLE crawls');
  }
}
