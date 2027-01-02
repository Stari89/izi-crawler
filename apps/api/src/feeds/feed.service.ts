import { FEED_PAGE_SIZE } from '@izi-crawler/shared';
import { Inject, Injectable } from '@nestjs/common';
import { And, type EntityManager, LessThanOrEqual, MoreThan } from 'typeorm';
import { Clock } from '../common/clock.js';
import { CrawlChange } from './crawl-change.entity.js';
import { PersonChange } from './person-change.entity.js';

/** One change to a record. A null record means the record is gone. */
export type FeedRecord = { kind: string; id: string; record: object | null };
export type FeedPage<C> = { changes: C[]; position: number; more: boolean };

/**
 * The numbered change feeds: one per person and one per crawl, each counting from 1.
 * Every method runs in the caller's transaction. The row lock that the counter's UPDATE takes
 * makes a feed's numbers gapless and in commit order.
 */
@Injectable()
export class FeedService {
  constructor(@Inject(Clock) private readonly clock: Clock) {}

  appendToPerson(tx: EntityManager, personId: string, change: FeedRecord): Promise<number> {
    return this.append(tx, 'persons', 'person_changes', 'person_id', personId, change);
  }

  appendToCrawl(tx: EntityManager, crawlId: string, change: FeedRecord): Promise<number> {
    return this.append(tx, 'crawls', 'crawl_changes', 'crawl_id', crawlId, change);
  }

  /**
   * The newest record of one thing in a person's own feed, as their device has it (null when the
   * newest says it is gone, undefined when the feed never held it).
   */
  async latestOfPerson(
    tx: EntityManager,
    personId: string,
    kind: string,
    recordId: string,
  ): Promise<unknown> {
    const change = await tx.getRepository(PersonChange).findOne({
      where: { personId, kind, recordId },
      order: { seq: 'DESC' },
    });
    return change ? change.record : undefined;
  }

  /**
   * Sets one value in the records a crawl's feed already holds: of this kind, and of these record
   * IDs or of all. For "Delete my data" only, which takes the person's name out of what was
   * written before: a feed keeps its history, and everyone who may read it reads it again from
   * its start. No number changes and nothing is appended; the devices that have the records are
   * told by the changes the deletion appends. The caller holds the crawl's row.
   */
  async blankInCrawl(
    tx: EntityManager,
    crawlId: string,
    kind: string,
    recordIds: string[] | null,
    key: string,
    value: string | null,
  ): Promise<void> {
    await tx.query(
      `UPDATE crawl_changes SET record = jsonb_set(record, ARRAY[$4::text],
                                           COALESCE(to_jsonb($5::text), 'null'::jsonb))
       WHERE crawl_id = $1 AND kind = $2 AND record IS NOT NULL
         AND ($3::uuid[] IS NULL OR record_id = ANY($3::uuid[]))`,
      [crawlId, kind, recordIds, key, value],
    );
  }

  /**
   * Sets keys to null in the records a crawl's feed already holds of one kind, where the record
   * names this person under `personKey`. For "Delete my data" only, like `blankInCrawl`, for
   * records that are not found by their own ID: a check-in's ID is chosen by a device, and only
   * the person in the record says whose it was. No number changes and nothing is appended. The
   * caller holds the crawl's row.
   */
  async blankByPersonInCrawl(
    tx: EntityManager,
    crawlId: string,
    kind: string,
    personKey: string,
    personId: string,
    keys: string[],
  ): Promise<void> {
    const blank = Object.fromEntries(keys.map((key) => [key, null]));
    await tx.query(
      `UPDATE crawl_changes SET record = record || $5::jsonb
       WHERE crawl_id = $1 AND kind = $2 AND record IS NOT NULL
         AND lower(record->>$3) = lower($4)`,
      [crawlId, kind, personKey, personId, JSON.stringify(blank)],
    );
  }

  async readPerson(
    tx: EntityManager,
    personId: string,
    after: number,
  ): Promise<FeedPage<PersonChange>> {
    const last = await this.lastNumber(tx, 'persons', personId);
    const changes = await tx.getRepository(PersonChange).find({
      where: { personId, seq: MoreThan(after > last ? 0 : after) },
      order: { seq: 'ASC' },
      take: FEED_PAGE_SIZE + 1,
    });
    return this.page(changes, last);
  }

  /**
   * A page of the crawl's feed after `after`. With `upTo`, the feed ends at that number for this
   * reader (someone who left reads up to the moment they left), and `upTo` stands in for the
   * feed's last number everywhere: no change beyond it is read, a position beyond it starts the
   * feed again, it is the answer's position when there is nothing to send, and `more` counts up to
   * it only. The real last number must never reach such a reader: it would say how much happened
   * since, and a device that kept it as its position would skip those changes on the day the cap
   * goes (the crawl ended, or the person was let back in).
   */
  async readCrawl(
    tx: EntityManager,
    crawlId: string,
    after: number,
    upTo?: number,
  ): Promise<FeedPage<CrawlChange>> {
    const real = await this.lastNumber(tx, 'crawls', crawlId);
    const last = upTo === undefined ? real : Math.min(real, upTo);
    const changes = await tx.getRepository(CrawlChange).find({
      where: { crawlId, seq: And(MoreThan(after > last ? 0 : after), LessThanOrEqual(last)) },
      order: { seq: 'ASC' },
      take: FEED_PAGE_SIZE + 1,
    });
    return this.page(changes, last);
  }

  private async append(
    tx: EntityManager,
    owners: 'persons' | 'crawls',
    changes: 'person_changes' | 'crawl_changes',
    ownerColumn: 'person_id' | 'crawl_id',
    ownerId: string,
    change: FeedRecord,
  ): Promise<number> {
    const result: unknown = await tx.query(
      `UPDATE ${owners} SET feed_seq = feed_seq + 1 WHERE id = $1 RETURNING feed_seq`,
      [ownerId],
    );
    // The postgres driver answers an UPDATE as [rows, affectedCount].
    const rows = (Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result) as {
      feed_seq: string;
    }[];
    if (rows.length === 0) throw new Error(`No ${owners} row ${ownerId} to append a change to`);
    const seq = Number(rows[0]!.feed_seq);
    await tx.query(
      `INSERT INTO ${changes} (${ownerColumn}, seq, kind, record_id, record, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [ownerId, seq, change.kind, change.id, change.record, this.clock.now()],
    );
    return seq;
  }

  private async lastNumber(tx: EntityManager, owners: 'persons' | 'crawls', id: string) {
    const rows: { feed_seq: string }[] = await tx.query(
      `SELECT feed_seq FROM ${owners} WHERE id = $1`,
      [id],
    );
    if (rows.length === 0) throw new Error(`No ${owners} row ${id} to read a feed of`);
    return Number(rows[0]!.feed_seq);
  }

  private page<C extends { seq: number }>(found: C[], last: number): FeedPage<C> {
    const more = found.length > FEED_PAGE_SIZE;
    const changes = more ? found.slice(0, FEED_PAGE_SIZE) : found;
    return { changes, position: changes.at(-1)?.seq ?? last, more };
  }
}
