import {
  type ActionEnvelope,
  type ActionResult,
  type PushRequest,
  type PushResponse,
  REFUSALS,
  type RefusalCode,
} from '@izi-crawler/shared';
import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager, In } from 'typeorm';
import { Clock } from '../common/clock.js';
import type { Identity } from '../identity/token.service.js';
import { ACTION_HANDLERS, type ActionHandler, type ActionOutcome } from './action-handler.js';
import { correctTime } from './clock-correction.js';
import { ProcessedAction } from './processed-action.entity.js';

type Batch = { tx: EntityManager; personId: string; sentAt: Date; now: Date };

/** Takes a device's outbox actions and answers each one: accepted or refused. */
@Injectable()
export class SyncService {
  private readonly handlers: Map<string, ActionHandler<unknown>>;

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(ACTION_HANDLERS) handlers: ActionHandler<unknown>[],
  ) {
    this.handlers = new Map();
    for (const handler of handlers) {
      if (this.handlers.has(handler.type)) {
        throw new Error(`Two action handlers for ${handler.type}`);
      }
      this.handlers.set(handler.type, handler);
    }
  }

  /**
   * One transaction for the whole batch. Any unexpected error rolls it all back; the device sends
   * the batch again, and the stored answers make that safe.
   */
  push(identity: Identity, request: PushRequest): Promise<PushResponse> {
    const now = this.clock.now();
    const sentAt = new Date(request.sentAt);
    return this.ds.transaction(async (tx) => {
      // Two batches of one person never interleave: the second waits here for the first.
      await tx.query('SELECT id FROM persons WHERE id = $1 FOR UPDATE', [identity.personId]);
      const batch: Batch = { tx, personId: identity.personId, sentAt, now };
      const results: ActionResult[] = [];
      for (const action of request.actions) results.push(await this.process(batch, action));
      return { results };
    });
  }

  private async process(batch: Batch, action: ActionEnvelope): Promise<ActionResult> {
    const { tx, personId, now } = batch;
    const stored = await tx.findOneBy(ProcessedAction, { actionId: action.id });
    if (stored) {
      // An ID another person used first is not this person's repeat: refuse, and store nothing.
      if (stored.personId !== personId) return result(action.id, refusal('invalid_action'));
      if (stored.status === 'accepted') return result(action.id, { status: 'accepted' });
      return {
        id: action.id,
        status: 'refused',
        code: stored.code as RefusalCode,
        reason: stored.reason ?? REFUSALS[stored.code as RefusalCode],
      };
    }

    const outcome = await this.decide(batch, action);
    await tx.insert(ProcessedAction, {
      actionId: action.id,
      personId,
      type: action.type,
      status: outcome.status,
      code: outcome.status === 'refused' ? outcome.code : null,
      reason: outcome.status === 'refused' ? REFUSALS[outcome.code] : null,
      receivedAt: now,
    });
    return result(action.id, outcome);
  }

  private async decide(batch: Batch, action: ActionEnvelope): Promise<ActionOutcome> {
    const { tx, personId, sentAt, now } = batch;
    const dependsOn = [...new Set(action.dependsOn ?? [])];
    if (dependsOn.length > 0) {
      const accepted = await tx.countBy(ProcessedAction, {
        actionId: In(dependsOn),
        personId,
        status: 'accepted',
      });
      if (accepted < dependsOn.length) return refusal('depends_on_refused');
    }

    const handler = this.handlers.get(action.type);
    if (!handler) return refusal('invalid_action');
    const parsed = handler.schema.safeParse(action);
    if (!parsed.success) return refusal(handler.invalidCode?.(parsed.error) ?? 'invalid_action');

    return handler.handle(parsed.data, {
      tx,
      personId,
      happenedAt: correctTime(new Date(action.happenedAt), sentAt, now),
      now,
    });
  }
}

function refusal(code: RefusalCode): ActionOutcome {
  return { status: 'refused', code };
}

function result(id: string, outcome: ActionOutcome): ActionResult {
  if (outcome.status === 'accepted') return { id, status: 'accepted' };
  return { id, status: 'refused', code: outcome.code, reason: REFUSALS[outcome.code] };
}
