import {
  type ProfileRecord,
  type RefusalCode,
  type SetNameAction,
  setNameActionSchema,
} from '@izi-crawler/shared';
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

  /** `name_length` only when the length is all that is wrong; a NUL or lone surrogate is not. */
  invalidCode(error: z.ZodError): RefusalCode {
    const onlyLength = error.issues.every(
      (issue) =>
        issue.path[0] === 'name' && (issue.code === 'too_small' || issue.code === 'too_big'),
    );
    return onlyLength ? 'name_length' : 'invalid_action';
  }

  async handle(action: SetNameAction, ctx: ActionContext): Promise<ActionOutcome> {
    const person = await ctx.tx.findOneByOrFail(Person, { id: ctx.personId });
    // A newer change already stands: this older one is accepted and changes nothing. On a tie
    // (times are capped at the batch's now) the later one in outbox order wins.
    if (person.nameChangedAt && person.nameChangedAt > ctx.happenedAt) {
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
      record: { personId: ctx.personId, name: action.name } satisfies ProfileRecord,
    });
    await this.events.nameChanged(ctx.tx, ctx.personId, action.name);
    return { status: 'accepted' };
  }
}
