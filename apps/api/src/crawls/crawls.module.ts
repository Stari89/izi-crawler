import { Module } from '@nestjs/common';
import { FeedsModule } from '../feeds/feeds.module.js';
import { CrawlAdmins } from './crawl-admins.js';
import { CrawlLocks } from './crawl-locks.js';
import { CrawlMembersFeed } from './crawl-members.feed.js';
import { CrawlsController } from './crawls.controller.js';
import { CrawlsService } from './crawls.service.js';
import { InviteCodes } from './invite-codes.js';
import { InvitesController } from './invites.controller.js';
import { InvitesService } from './invites.service.js';
import { JoinRequestsController } from './join-requests.controller.js';
import { JoinRequests } from './join-requests.js';
import { JoinRequestsService } from './join-requests.service.js';
import { StartCrawlHandler } from './start-crawl.handler.js';

@Module({
  imports: [FeedsModule],
  controllers: [CrawlsController, InvitesController, JoinRequestsController],
  providers: [
    CrawlLocks,
    CrawlsService,
    CrawlAdmins,
    StartCrawlHandler,
    CrawlMembersFeed,
    InviteCodes,
    InvitesService,
    JoinRequests,
    JoinRequestsService,
  ],
  exports: [CrawlLocks, StartCrawlHandler],
})
export class CrawlsModule {}
