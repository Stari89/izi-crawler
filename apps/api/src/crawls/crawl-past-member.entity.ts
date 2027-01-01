import { Column, Entity, Index, PrimaryColumn } from 'typeorm';
import { bigintAsNumber } from '../database/bigint-transformer.js';

export type HowGone = 'left' | 'removed';

/**
 * Someone who was in the crawl and is not any more. A person has a row here or in
 * `crawl_members`, never in both. "Someone who left" is a `'left'` row only: a removed person
 * keeps nothing of the crawl and gets nothing more of it.
 */
@Entity({ name: 'crawl_past_members' })
@Index('crawl_past_members_person_id', ['personId'])
export class CrawlPastMember {
  @PrimaryColumn({ name: 'crawl_id', type: 'uuid' })
  crawlId!: string;

  @PrimaryColumn({ name: 'person_id', type: 'uuid' })
  personId!: string;

  @Column({ type: 'text' })
  how!: HowGone;

  @Column({ type: 'timestamptz' })
  at!: Date;

  /** The crawl feed's last number when they went: what someone who left reads up to. */
  @Column({ name: 'feed_seq_at', type: 'bigint', transformer: bigintAsNumber })
  feedSeqAt!: number;
}
