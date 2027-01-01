import { Module } from '@nestjs/common';
import { FeedsModule } from '../feeds/feeds.module.js';
import { CrawlLocks } from './crawl-locks.js';
import { CrawlMembersFeed } from './crawl-members.feed.js';
import { CrawlsController } from './crawls.controller.js';
import { CrawlsService } from './crawls.service.js';
import { InviteCodes } from './invite-codes.js';
import { InvitesController } from './invites.controller.js';
import { InvitesService } from './invites.service.js';
import { StartCrawlHandler } from './start-crawl.handler.js';

@Module({
  imports: [FeedsModule],
  controllers: [CrawlsController, InvitesController],
  providers: [
    CrawlLocks,
    CrawlsService,
    StartCrawlHandler,
    CrawlMembersFeed,
    InviteCodes,
    InvitesService,
  ],
  exports: [CrawlLocks, StartCrawlHandler],
})
export class CrawlsModule {}
