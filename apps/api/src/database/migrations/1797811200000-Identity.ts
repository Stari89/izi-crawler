import type { MigrationInterface, QueryRunner } from 'typeorm';

export class Identity1797811200000 implements MigrationInterface {
  name = 'Identity1797811200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE persons (
        id uuid PRIMARY KEY,
        name text,
        name_changed_at timestamptz,
        feed_seq bigint NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL,
        CONSTRAINT persons_name_length CHECK (name IS NULL OR char_length(name) BETWEEN 1 AND 40)
      )`);
    await queryRunner.query(`
      CREATE TABLE devices (
        id uuid PRIMARY KEY,
        person_id uuid NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
        public_key bytea NOT NULL UNIQUE,
        created_at timestamptz NOT NULL,
        CONSTRAINT devices_public_key_length CHECK (octet_length(public_key) = 32)
      )`);
    await queryRunner.query('CREATE INDEX devices_person_id ON devices (person_id)');
    await queryRunner.query(`
      CREATE TABLE auth_challenges (
        id uuid PRIMARY KEY,
        device_id uuid NOT NULL REFERENCES devices (id) ON DELETE CASCADE,
        nonce bytea NOT NULL,
        expires_at timestamptz NOT NULL
      )`);
    await queryRunner.query(
      'CREATE INDEX auth_challenges_device_id ON auth_challenges (device_id)',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX auth_challenges_device_id');
    await queryRunner.query('DROP TABLE auth_challenges');
    await queryRunner.query('DROP INDEX devices_person_id');
    await queryRunner.query('DROP TABLE devices');
    await queryRunner.query('DROP TABLE persons');
  }
}
