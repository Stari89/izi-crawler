import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { type EntityManager, In } from 'typeorm';
import { PersonEvents } from '../common/person-events.js';
import { FeedService } from '../feeds/feed.service.js';
import { toMemberRecord } from './crawl-record.js';
import { CrawlMember } from './crawl-member.entity.js';
import { Crawl } from './crawl.entity.js';

/**
 * Keeps the member records in the crawl feeds, and the starter's name a crawl keeps, in step with
 * the person's name.
 */
@Injectable()
export class CrawlMembersFeed implements OnModuleInit {
  constructor(
    @Inject(PersonEvents) private readonly events: PersonEvents,
    @Inject(FeedService) private readonly feeds: FeedService,
  ) {}

  onModuleInit(): void {
    this.events.onNameChanged((tx, personId, name) => this.nameChanged(tx, personId, name));
  }

  /**
   * A member change in every crawl the person is in that is on. An ended crawl keeps the names it
   * ended with: a later name would otherwise reach everyone who was ever in a crawl with the
   * person, and every push would have to lock every crawl the person was ever in. The push holds
   * the locks of these crawls already (`CrawlLocks.lockCrawlsThatAreOn`).
   */
  private async nameChanged(tx: EntityManager, personId: string, name: string): Promise<void> {
    const memberships = await tx
      .getRepository(CrawlMember)
      .createQueryBuilder('member')
      .innerJoin(Crawl, 'crawl', 'crawl.id = member.crawlId')
      .where('member.personId = :personId', { personId })
      .andWhere('crawl.endedAt IS NULL')
      .orderBy('member.crawlId', 'ASC')
      .getMany();
    for (const member of memberships) {
      await this.feeds.appendToCrawl(tx, member.crawlId, {
        kind: 'member',
        id: personId,
        record: toMemberRecord(member, { name }),
      });
    }
    // The name a crawl keeps for its starter follows them only while they are in it. Once they
    // have left or were removed it stays as it was: a name they take later is not the crawl's.
    // No `crawl-details` is written for it, as before: that record has the name of the moment
    // it was written.
    if (memberships.length > 0) {
      await tx.update(
        Crawl,
        { id: In(memberships.map((member) => member.crawlId)), startedBy: personId },
        { startedByName: name },
      );
    }
  }
}
