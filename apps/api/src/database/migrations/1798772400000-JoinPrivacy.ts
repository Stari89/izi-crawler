import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Three things that joining keeps from people who are not meant to have them.
 *
 * **The starter's name a crawl keeps** (`crawls.started_by_name`). Until now the name was read
 * from the starter's own row whenever it was shown, so a starter who had left or was removed and
 * then took another name showed that name in the crawl. The crawl now keeps the name itself: it
 * follows the starter while they are in the crawl and stays as it was once they have gone.
 * Filled in here: a crawl that is on gets the name its starter has now (for a starter who went
 * before this migration that is the name the crawl showed until today), and an ended crawl that
 * still has a starter the name its last `crawl-details` record has.
 *
 * **Requests to join are for whoever may answer them.** The pull now sends a request's record
 * only to someone who may answer it. Until now every member's device received every request, so
 * a device may hold requests its person may not answer. Each request that waits is therefore
 * written to its crawl's feed again here: first gone, which every member's device reads, then
 * its record, which only those who may answer get. The pull asks for the newest record of a
 * request at every read, so those records get an index of their own. Like `InvitesAndSettings`, this writes feed
 * changes without `FeedService` and takes a time without `Clock`: a migration has neither.
 *
 * **The names of people who deleted their data.** "Delete my data" now takes the person's name
 * out of what the feeds of crawls already hold. For those who deleted their data before, it is
 * done here as far as the rows still say whose a record was: a `member` record of a person who
 * has no row any more loses its name, and so do the `crawl-details` records of a crawl whose
 * starter is gone. (Their requests' records name nobody who can be found; the pull sends an old
 * request's record to no one.) Nothing is appended for it: a device that read such a record
 * before keeps the name until it reads the feed again.
 *
 * The API of the version before still runs for a moment after this migration. A crawl it starts
 * in that moment keeps no name for its starter, and a name a starter sets then does not reach
 * `started_by_name`, until that starter next sets a name; and it sends the requests of that
 * moment to every member. Nothing repairs those.
 */
export class JoinPrivacy1798772400000 implements MigrationInterface {
  name = 'JoinPrivacy1798772400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE crawls ADD COLUMN started_by_name text');
    await queryRunner.query(`
      UPDATE crawls c SET started_by_name = p.name
      FROM persons p WHERE p.id = c.started_by AND c.ended_at IS NULL`);
    await queryRunner.query(`
      UPDATE crawls c SET started_by_name = (
        SELECT d.record->>'startedByName' FROM crawl_changes d
        WHERE d.crawl_id = c.id AND d.kind = 'crawl-details' AND d.record IS NOT NULL
        ORDER BY d.seq DESC LIMIT 1
      )
      WHERE c.ended_at IS NOT NULL AND c.started_by IS NOT NULL`);

    await queryRunner.query(`
      UPDATE crawl_changes ch SET record = jsonb_set(ch.record, '{name}', 'null'::jsonb)
      WHERE ch.kind = 'member' AND ch.record IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM persons p WHERE p.id = ch.record_id)`);
    await queryRunner.query(`
      UPDATE crawl_changes ch SET record = jsonb_set(ch.record, '{startedByName}', 'null'::jsonb)
      WHERE ch.kind = 'crawl-details' AND ch.record IS NOT NULL
        AND EXISTS (SELECT 1 FROM crawls c WHERE c.id = ch.crawl_id AND c.started_by IS NULL)`);

    await queryRunner.query(`
      CREATE INDEX crawl_changes_join_requests ON crawl_changes (crawl_id, record_id, seq)
      WHERE kind = 'join-request' AND record IS NOT NULL`);

    const now = new Date();
    const waiting: {
      id: string;
      crawl_id: string;
      asked_at: Date;
      name: string | null;
      removed: boolean;
    }[] = await queryRunner.query(`
      SELECT r.id, r.crawl_id, r.asked_at, p.name,
             EXISTS (SELECT 1 FROM crawl_past_members g
                     WHERE g.crawl_id = r.crawl_id AND g.person_id = r.person_id
                       AND g.how = 'removed') AS removed
      FROM join_requests r
        JOIN crawls c ON c.id = r.crawl_id
        JOIN persons p ON p.id = r.person_id
      WHERE r.status = 'waiting' AND c.ended_at IS NULL
      ORDER BY r.crawl_id, r.asked_at, r.id`);
    for (const request of waiting) {
      const record = {
        id: request.id,
        crawlId: request.crawl_id,
        name: request.name ?? '',
        askedAt: request.asked_at.toISOString(),
        removedEarlier: request.removed,
      };
      for (const written of [null, record]) {
        const result: unknown = await queryRunner.query(
          'UPDATE crawls SET feed_seq = feed_seq + 1 WHERE id = $1 RETURNING feed_seq',
          [request.crawl_id],
        );
        // The postgres driver answers an UPDATE as [rows, affectedCount].
        const rows = (Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result) as {
          feed_seq: string;
        }[];
        await queryRunner.query(
          `INSERT INTO crawl_changes (crawl_id, seq, kind, record_id, record, created_at)
           VALUES ($1, $2, 'join-request', $3, $4, $5)`,
          [request.crawl_id, Number(rows[0]!.feed_seq), request.id, written, now],
        );
      }
    }
  }

  /** The changes written to the feeds stay: a feed's numbers have no gaps. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS crawl_changes_join_requests');
    await queryRunner.query('ALTER TABLE crawls DROP COLUMN started_by_name');
  }
}
