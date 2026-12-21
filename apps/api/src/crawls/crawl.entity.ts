import { Column, Entity, PrimaryColumn } from 'typeorm';
import { bigintAsNumber } from '../database/bigint-transformer.js';

@Entity({ name: 'crawls' })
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
}
