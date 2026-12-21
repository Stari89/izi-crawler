import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { PersonEvents } from '../common/person-events.js';
import { FeedService } from '../feeds/feed.service.js';
import { toMemberRecord } from './crawl-record.js';
import { CrawlMember } from './crawl-member.entity.js';

/** Keeps the member records in the crawl feeds in step with the person's name. */
@Injectable()
export class CrawlMembersFeed implements OnModuleInit {
  constructor(
    @Inject(PersonEvents) private readonly events: PersonEvents,
    @Inject(FeedService) private readonly feeds: FeedService,
  ) {}

  onModuleInit(): void {
    this.events.onNameChanged((tx, personId, name) => this.nameChanged(tx, personId, name));
  }

  /** A member change in every crawl the person is in, ended ones too, in ascending crawl ID. */
  private async nameChanged(tx: EntityManager, personId: string, name: string): Promise<void> {
    const memberships = await tx.find(CrawlMember, {
      where: { personId },
      order: { crawlId: 'ASC' },
    });
    for (const member of memberships) {
      await this.feeds.appendToCrawl(tx, member.crawlId, {
        kind: 'member',
        id: personId,
        record: toMemberRecord(member, { name }),
      });
    }
  }
}
