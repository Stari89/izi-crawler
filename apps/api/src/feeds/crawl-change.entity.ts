import { Column, Entity, PrimaryColumn } from 'typeorm';
import { bigintAsNumber } from '../database/bigint-transformer.js';

@Entity({ name: 'crawl_changes' })
export class CrawlChange {
  @PrimaryColumn({ name: 'crawl_id', type: 'uuid' })
  crawlId!: string;

  @PrimaryColumn({ type: 'bigint', transformer: bigintAsNumber })
  seq!: number;

  @Column({ type: 'text' })
  kind!: string;

  @Column({ name: 'record_id', type: 'uuid' })
  recordId!: string;

  /** Null means the record is gone. */
  @Column({ type: 'jsonb', nullable: true })
  record!: unknown;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
