import type { RefusalCode } from '@izi-crawler/shared';
import type { EntityManager } from 'typeorm';
import type { z } from 'zod';

/** What a handler gets besides the action. `personId` always comes from the access token. */
export type ActionContext = {
  tx: EntityManager;
  personId: string;
  /** When the action happened, corrected by the server's clock. */
  happenedAt: Date;
  /** The server's now, the same for the whole batch. */
  now: Date;
};

export type ActionOutcome = { status: 'accepted' } | { status: 'refused'; code: RefusalCode };

/** Handles one type of outbox action. Everything it changes goes through `ctx.tx`. */
export interface ActionHandler<A> {
  type: string;
  schema: z.ZodType<A>;
  /** The refusal for an action that fails `schema`; `invalid_action` when not given. */
  invalidCode?: (error: z.ZodError) => RefusalCode;
  handle(action: A, ctx: ActionContext): Promise<ActionOutcome>;
}

/**
 * The list of every action handler. Modules that own handlers export them as classes, and
 * SyncModule provides this token as an array of them.
 */
export const ACTION_HANDLERS = Symbol('ACTION_HANDLERS');
