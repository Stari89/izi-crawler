import { randomInt } from 'node:crypto';
import type { MigrationInterface, QueryRunner } from 'typeorm';

// The code's shape as it was when this migration was written: 6 characters from these 32.
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const LENGTH = 6;

function makeCode(): string {
  let code = '';
  for (let i = 0; i < LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

/**
 * Invites and crawl settings: a crawl's invite code, who lets people in and who started it, and a
 * device's count of wrong invite codes.
 *
 * It also fills them in for the crawls that exist: the starter is the earliest admin, and every
 * crawl that is on gets a code and a `crawl-details` change in its feed, so that its members'
 * devices receive the code. That is the one place a feed change is written without `FeedService`
 * and a time is taken without `Clock`: a migration has neither.
 *
 * Nothing in the database says that an ended crawl has no code. The API of the version before
 * still runs for a moment after this migration (and for longer after a rollback to its image): it
 * ends a crawl without touching the code, and a `CHECK` would refuse that end. Such a crawl keeps
 * its code, which no look-up finds (they ask for a crawl that is on). A crawl that API starts in
 * that moment has no code and no `crawl-details` change, and a person whose data it deletes in
 * that moment stays named as the starter of their crawls. Nothing repairs those three yet.
 *
 * `started_by` is a person's ID with no foreign key, on purpose. With one, the database reads the
 * starter's row (`FOR KEY SHARE`) when a transaction writes a crawl's row a second time, and
 * nearly every transaction does: the change, then the feed's number. That is a lock on a person
 * taken after the crawl's, against the order every transaction keeps, and a call by one admin
 * deadlocked with an End by the starter. "Delete my data" sets the column to null itself, under
 * the crawl's lock.
 */
export class InvitesAndSettings1798761600000 implements MigrationInterface {
  name = 'InvitesAndSettings1798761600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE crawls
        ADD COLUMN invite_code text,
        ADD COLUMN lets_in text NOT NULL DEFAULT 'admins',
        ADD COLUMN started_by uuid,
        ADD CONSTRAINT crawls_invite_code_shape CHECK (invite_code ~ '^[2-9A-HJ-NP-Z]{6}$'),
        ADD CONSTRAINT crawls_lets_in CHECK (lets_in IN ('admins', 'members')),
        ADD CONSTRAINT crawls_name_length
          CHECK (name IS NULL OR char_length(name) BETWEEN 1 AND 40)`);
    // `retryTransaction` knows this index by its name: two starts that pick one code run again.
    await queryRunner.query('CREATE UNIQUE INDEX crawls_invite_code ON crawls (invite_code)');
    await queryRunner.query('CREATE INDEX crawls_started_by ON crawls (started_by)');
    await queryRunner.query(`
      ALTER TABLE devices
        ADD COLUMN invite_misses integer NOT NULL DEFAULT 0,
        ADD COLUMN invite_miss_window_at timestamptz`);

    await queryRunner.query(`
      UPDATE crawls c SET started_by = (
        SELECT m.person_id FROM crawl_members m
        WHERE m.crawl_id = c.id AND m.is_admin
        ORDER BY m.joined_at, m.person_id LIMIT 1
      )`);

    const now = new Date();
    const on: { id: string; started_by_name: string | null }[] = await queryRunner.query(`
      SELECT c.id, p.name AS started_by_name
      FROM crawls c LEFT JOIN persons p ON p.id = c.started_by
      WHERE c.ended_at IS NULL ORDER BY c.id`);
    const taken = new Set<string>();
    for (const crawl of on) {
      let code = makeCode();
      while (taken.has(code)) code = makeCode();
      taken.add(code);
      const result: unknown = await queryRunner.query(
        `UPDATE crawls SET invite_code = $2, feed_seq = feed_seq + 1 WHERE id = $1
         RETURNING feed_seq`,
        [crawl.id, code],
      );
      // The postgres driver answers an UPDATE as [rows, affectedCount].
      const rows = (Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result) as {
        feed_seq: string;
      }[];
      await queryRunner.query(
        `INSERT INTO crawl_changes (crawl_id, seq, kind, record_id, record, created_at)
         VALUES ($1, $2, 'crawl-details', $1, $3, $4)`,
        [
          crawl.id,
          Number(rows[0]!.feed_seq),
          {
            crawlId: crawl.id,
            inviteCode: code,
            letsIn: 'admins',
            startedByName: crawl.started_by_name,
          },
          now,
        ],
      );
    }
  }

  /**
   * The `crawl-details` changes stay in the feeds: a feed's numbers have no gaps, so a change
   * cannot be taken out. A device skips a kind it does not know.
   */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE devices DROP COLUMN invite_miss_window_at, DROP COLUMN invite_misses`);
    await queryRunner.query('DROP INDEX crawls_started_by');
    await queryRunner.query('DROP INDEX crawls_invite_code');
    await queryRunner.query(`
      ALTER TABLE crawls
        DROP CONSTRAINT crawls_name_length,
        DROP CONSTRAINT crawls_lets_in,
        DROP CONSTRAINT crawls_invite_code_shape,
        DROP COLUMN started_by,
        DROP COLUMN lets_in,
        DROP COLUMN invite_code`);
  }
}
