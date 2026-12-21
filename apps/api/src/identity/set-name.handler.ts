import { type RefusalCode, type SetNameAction, setNameActionSchema } from '@izi-crawler/shared';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { PersonEvents } from '../common/person-events.js';
import { FeedService } from '../feeds/feed.service.js';
import type { ActionContext, ActionHandler, ActionOutcome } from '../sync/action-handler.js';
import { Person } from './person.entity.js';

/** Sets the person's name. The last change by the time it happened wins. */
@Injectable()
export class SetNameHandler implements ActionHandler<SetNameAction> {
  readonly type = 'set-name';
  readonly schema = setNameActionSchema;

  constructor(
    @Inject(FeedService) private readonly feeds: FeedService,
    @Inject(PersonEvents) private readonly events: PersonEvents,
  ) {}

  invalidCode(error: z.ZodError): RefusalCode {
    const badLength = error.issues.some(
      (issue) =>
        issue.path[0] === 'name' && (issue.code === 'too_small' || issue.code === 'too_big'),
    );
    return badLength ? 'name_length' : 'invalid_action';
  }

  async handle(action: SetNameAction, ctx: ActionContext): Promise<ActionOutcome> {
    const person = await ctx.tx.findOneByOrFail(Person, { id: ctx.personId });
    // A newer change already stands: this older one is accepted and changes nothing.
    if (person.nameChangedAt && person.nameChangedAt >= ctx.happenedAt) {
      return { status: 'accepted' };
    }
    await ctx.tx.update(
      Person,
      { id: ctx.personId },
      { name: action.name, nameChangedAt: ctx.happenedAt },
    );
    await this.feeds.appendToPerson(ctx.tx, ctx.personId, {
      kind: 'profile',
      id: ctx.personId,
      record: { personId: ctx.personId, name: action.name },
    });
    await this.events.nameChanged(ctx.tx, ctx.personId, action.name);
    return { status: 'accepted' };
  }
}
