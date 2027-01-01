import {
  type CrawlSettingsRequest,
  type CrawlSettingsResponse,
  type EndCrawlResponse,
  type LeaveCrawlResponse,
  crawlSettingsRequestSchema,
} from '@izi-crawler/shared';
import { Body, Controller, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ZodBody } from '../common/zod-body.pipe.js';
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

  @Post(':crawlId/leave')
  @HttpCode(200)
  async leave(
    @CurrentIdentity() identity: Identity,
    @Param('crawlId') crawlId: string,
  ): Promise<LeaveCrawlResponse> {
    return { crawl: await this.crawls.leave(identity, crawlId) };
  }

  @Post(':crawlId/settings')
  @HttpCode(200)
  async settings(
    @CurrentIdentity() identity: Identity,
    @Param('crawlId') crawlId: string,
    @Body(new ZodBody(crawlSettingsRequestSchema)) body: CrawlSettingsRequest,
  ): Promise<CrawlSettingsResponse> {
    await this.crawls.changeSettings(identity, crawlId, body);
    return {};
  }
}
