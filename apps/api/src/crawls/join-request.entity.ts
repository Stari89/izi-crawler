import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/** `'waiting'` until it is answered; `'declined'` until its person asks again or closes it. */
export type JoinRequestRowStatus = 'waiting' | 'declined';

/**
 * A request to join a crawl. A request that was let in, cancelled or ended with its crawl has no
 * row. A waiting one is written and deleted under its crawl's lock and its person's; a declined
 * one has no record in the crawl's feed, and its person's lock is enough for it.
 */
@Entity({ name: 'join_requests' })
@Index('join_requests_crawl_person', ['crawlId', 'personId'], { unique: true })
@Index('join_requests_person_id', ['personId'])
export class JoinRequest {
  /** Made on the device (UUID version 7). */
  @PrimaryColumn({ type: 'uuid' })
  id!: string;

  @Column({ name: 'crawl_id', type: 'uuid' })
  crawlId!: string;

  @Column({ name: 'person_id', type: 'uuid' })
  personId!: string;

  @Column({ type: 'text' })
  status!: JoinRequestRowStatus;

  @Column({ name: 'asked_at', type: 'timestamptz' })
  askedAt!: Date;

  @Column({ name: 'answered_at', type: 'timestamptz', nullable: true })
  answeredAt!: Date | null;
}
