import type { EndCrawlResponse } from '@izi-crawler/shared';
import { Controller, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { CurrentIdentity } from '../identity/current-identity.decorator.js';
import type { Identity } from '../identity/token.service.js';
import { CrawlsService } from './crawls.service.js';

@Controller('crawls')
export class CrawlsController {
  constructor(@Inject(CrawlsService) private readonly crawls: CrawlsService) {}

  @Post(':crawlId/end')
  @HttpCode(200)
  async end(
    @CurrentIdentity() identity: Identity,
    @Param('crawlId') crawlId: string,
  ): Promise<EndCrawlResponse> {
    return { crawl: await this.crawls.end(identity, crawlId) };
  }
}
