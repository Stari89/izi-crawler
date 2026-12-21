import { type StartCrawlAction, startCrawlActionSchema } from '@izi-crawler/shared';
import { Inject, Injectable } from '@nestjs/common';
import type { ActionContext, ActionHandler, ActionOutcome } from '../sync/action-handler.js';
import { CrawlsService } from './crawls.service.js';

/** Starts a crawl with the device's crawl ID, at the time the action happened. */
@Injectable()
export class StartCrawlHandler implements ActionHandler<StartCrawlAction> {
  readonly type = 'start-crawl';
  readonly schema = startCrawlActionSchema;

  constructor(@Inject(CrawlsService) private readonly crawls: CrawlsService) {}

  handle(action: StartCrawlAction, ctx: ActionContext): Promise<ActionOutcome> {
    return this.crawls.start(ctx, action.crawlId);
  }
}
