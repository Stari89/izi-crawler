import type { LetsIn } from '@izi-crawler/shared';
import { Column, Entity, Index, PrimaryColumn } from 'typeorm';
import { bigintAsNumber } from '../database/bigint-transformer.js';

@Entity({ name: 'crawls' })
@Index('crawls_invite_code', ['inviteCode'], { unique: true })
@Index('crawls_started_by', ['startedBy'])
export class Crawl {
  @PrimaryColumn({ type: 'uuid' })
  id!: string;

  @Column({ type: 'text', nullable: true })
  name!: string | null;

  @Column({ name: 'started_at', type: 'timestamptz' })
  startedAt!: Date;

  @Column({ name: 'ended_at', type: 'timestamptz', nullable: true })
  endedAt!: Date | null;

  @Column({ name: 'feed_seq', type: 'bigint', default: 0, transformer: bigintAsNumber })
  feedSeq!: number;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  /** Made by the server at the start; null once the crawl has ended. */
  @Column({ name: 'invite_code', type: 'text', nullable: true })
  inviteCode!: string | null;

  /** Who may answer a request to join. */
  @Column({ name: 'lets_in', type: 'text', default: 'admins' })
  letsIn!: LetsIn;

  /** The person who started it; null once they have deleted their data. */
  @Column({ name: 'started_by', type: 'uuid', nullable: true })
  startedBy!: string | null;
}
