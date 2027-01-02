import { Module } from '@nestjs/common';
import { CheckInHandler } from '../crawls/check-in.handler.js';
import { CrawlsModule } from '../crawls/crawls.module.js';
import { StartCrawlHandler } from '../crawls/start-crawl.handler.js';
import { FeedsModule } from '../feeds/feeds.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { SetNameHandler } from '../identity/set-name.handler.js';
import { ACTION_HANDLERS, type ActionHandler } from './action-handler.js';
import { SyncController } from './sync.controller.js';
import { SyncService } from './sync.service.js';

@Module({
  imports: [IdentityModule, CrawlsModule, FeedsModule],
  controllers: [SyncController],
  providers: [
    SyncService,
    {
      provide: ACTION_HANDLERS,
      inject: [SetNameHandler, StartCrawlHandler, CheckInHandler],
      useFactory: (...handlers: ActionHandler<unknown>[]) => handlers,
    },
  ],
})
export class SyncModule {}
