import {
  type CrawlSettingsRequest,
  type CrawlSettingsResponse,
  type EndCrawlResponse,
  type LeaveCrawlResponse,
  type MakeAdminResponse,
  type RemoveMemberResponse,
  type StepDownResponse,
  crawlSettingsRequestSchema,
} from '@izi-crawler/shared';
import { Body, Controller, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ZodBody } from '../common/zod-body.pipe.js';
import { CurrentIdentity } from '../identity/current-identity.decorator.js';
import type { Identity } from '../identity/token.service.js';
import { CrawlAdmins } from './crawl-admins.js';
import { CrawlsService } from './crawls.service.js';

@Controller('crawls')
export class CrawlsController {
  constructor(
    @Inject(CrawlsService) private readonly crawls: CrawlsService,
    @Inject(CrawlAdmins) private readonly admins: CrawlAdmins,
  ) {}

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

  @Post(':crawlId/members/:personId/remove')
  @HttpCode(200)
  async remove(
    @CurrentIdentity() identity: Identity,
    @Param('crawlId') crawlId: string,
    @Param('personId') personId: string,
  ): Promise<RemoveMemberResponse> {
    await this.admins.remove(identity, crawlId, personId);
    return {};
  }

  @Post(':crawlId/members/:personId/make-admin')
  @HttpCode(200)
  async makeAdmin(
    @CurrentIdentity() identity: Identity,
    @Param('crawlId') crawlId: string,
    @Param('personId') personId: string,
  ): Promise<MakeAdminResponse> {
    await this.admins.makeAdmin(identity, crawlId, personId);
    return {};
  }

  @Post(':crawlId/step-down')
  @HttpCode(200)
  async stepDown(
    @CurrentIdentity() identity: Identity,
    @Param('crawlId') crawlId: string,
  ): Promise<StepDownResponse> {
    await this.admins.stepDown(identity, crawlId);
    return {};
  }
}
