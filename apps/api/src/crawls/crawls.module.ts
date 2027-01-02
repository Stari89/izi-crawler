import { Module } from '@nestjs/common';
import { FeedsModule } from '../feeds/feeds.module.js';
import { CheckInChanges } from './check-in-changes.js';
import { CheckInHandler } from './check-in.handler.js';
import { CheckInsController } from './check-ins.controller.js';
import { CheckIns } from './check-ins.js';
import { CrawlActions } from './crawl-actions.js';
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
  controllers: [CrawlsController, CheckInsController, InvitesController, JoinRequestsController],
  providers: [
    CrawlLocks,
    CrawlsService,
    CrawlAdmins,
    StartCrawlHandler,
    CrawlActions,
    CheckIns,
    CheckInChanges,
    CheckInHandler,
    CrawlMembersFeed,
    InviteCodes,
    InvitesService,
    JoinRequests,
    JoinRequestsService,
  ],
  exports: [CrawlLocks, StartCrawlHandler, CheckInHandler],
})
export class CrawlsModule {}
