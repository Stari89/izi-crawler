import type { MigrationInterface, QueryRunner } from 'typeorm';

export class FeedsAndSync1797811320000 implements MigrationInterface {
  name = 'FeedsAndSync1797811320000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE person_changes (
        person_id uuid NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
        seq bigint NOT NULL,
        kind text NOT NULL,
        record_id uuid NOT NULL,
        record jsonb,
        created_at timestamptz NOT NULL,
        PRIMARY KEY (person_id, seq)
      )`);
    await queryRunner.query(`
      CREATE TABLE crawl_changes (
        crawl_id uuid NOT NULL REFERENCES crawls (id) ON DELETE CASCADE,
        seq bigint NOT NULL,
        kind text NOT NULL,
        record_id uuid NOT NULL,
        record jsonb,
        created_at timestamptz NOT NULL,
        PRIMARY KEY (crawl_id, seq)
      )`);
    await queryRunner.query(`
      CREATE TABLE processed_actions (
        action_id uuid PRIMARY KEY,
        person_id uuid NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
        type text NOT NULL,
        status text NOT NULL,
        code text,
        reason text,
        received_at timestamptz NOT NULL,
        CONSTRAINT processed_actions_status CHECK (status IN ('accepted', 'refused'))
      )`);
    await queryRunner.query(
      'CREATE INDEX processed_actions_person_id ON processed_actions (person_id)',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX processed_actions_person_id');
    await queryRunner.query('DROP TABLE processed_actions');
    await queryRunner.query('DROP TABLE crawl_changes');
    await queryRunner.query('DROP TABLE person_changes');
  }
}
