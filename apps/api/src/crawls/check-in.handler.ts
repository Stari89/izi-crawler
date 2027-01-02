import { type CheckInAction, checkInActionSchema } from '@izi-crawler/shared';
import { Inject, Injectable } from '@nestjs/common';
import type { ActionContext, ActionHandler, ActionOutcome } from '../sync/action-handler.js';
import { CheckIns } from './check-ins.js';
import { CrawlActions } from './crawl-actions.js';

/**
 * A check-in: the crew is at this place. It runs in the push's transaction, which holds the
 * person's row and, when the person is a member of the crawl or left it, the crawl's row
 * (`CrawlLocks.lockCrawlsOfPush`, by the `crawlId` at the top of the action). It writes to the
 * crawl's feed only, so it needs no other person's row.
 *
 * The order of its questions is what keeps a refusal from telling anything: whether the person
 * may act in the crawl at that time comes first (`CrawlActions.mayActAt`), and only then is
 * anything of the crawl looked at.
 */
@Injectable()
export class CheckInHandler implements ActionHandler<CheckInAction> {
  readonly type = 'check-in';
  readonly schema = checkInActionSchema;

  constructor(
    @Inject(CrawlActions) private readonly actions: CrawlActions,
    @Inject(CheckIns) private readonly checkIns: CheckIns,
  ) {}

  async handle(action: CheckInAction, ctx: ActionContext): Promise<ActionOutcome> {
    const may = await this.actions.mayActAt(ctx.tx, ctx.personId, action.crawlId, ctx.happenedAt);
    if (!may.ok) return { status: 'refused', code: may.code };
    return this.checkIns.add(ctx.tx, may.crawlId, ctx.personId, ctx.now, {
      checkInId: action.checkInId,
      place: action.place,
      after: action.after,
      happenedAt: may.happenedAt,
    });
  }
}
