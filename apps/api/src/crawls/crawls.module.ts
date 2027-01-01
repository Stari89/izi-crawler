import { Module } from '@nestjs/common';
import { FeedsModule } from '../feeds/feeds.module.js';
import { CrawlLocks } from './crawl-locks.js';
import { CrawlMembersFeed } from './crawl-members.feed.js';
import { CrawlsController } from './crawls.controller.js';
import { CrawlsService } from './crawls.service.js';
import { StartCrawlHandler } from './start-crawl.handler.js';

@Module({
  imports: [FeedsModule],
  controllers: [CrawlsController],
  providers: [CrawlLocks, CrawlsService, StartCrawlHandler, CrawlMembersFeed],
  exports: [CrawlLocks, StartCrawlHandler],
})
export class CrawlsModule {}
