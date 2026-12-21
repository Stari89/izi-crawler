import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity({ name: 'crawl_members' })
@Index('crawl_members_person_id', ['personId'])
export class CrawlMember {
  @PrimaryColumn({ name: 'crawl_id', type: 'uuid' })
  crawlId!: string;

  @PrimaryColumn({ name: 'person_id', type: 'uuid' })
  personId!: string;

  @Column({ name: 'is_admin', type: 'boolean' })
  isAdmin!: boolean;

  @Column({ name: 'joined_at', type: 'timestamptz' })
  joinedAt!: Date;
}
