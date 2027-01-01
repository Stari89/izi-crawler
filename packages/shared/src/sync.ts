import { z } from 'zod';
import { PULL_MAX_CRAWLS, PUSH_MAX_ACTIONS } from './limits';
import { idSchema, timeSchema } from './ids';
import { actionEnvelopeSchema, actionResultSchema, receivedActionResultSchema } from './actions';
import {
  crawlChangeOnWireSchema,
  personChangeSchema,
  receivedCrawlChangeSchema,
  receivedPersonChangeSchema,
} from './records';

const afterSchema = z.number().int().nonnegative();

/**
 * A device stamps `sentAt` fresh on every send attempt, a retry included: when the gap between
 * `sentAt` and the server's now is more than `CLOCK_TOLERANCE_SECONDS`, the server shifts every
 * time in the batch by it, so an old `sentAt` on a resent body would move every time forward by
 * the delay.
 */
export const pushRequestSchema = z.object({
  sentAt: timeSchema,
  actions: z.array(actionEnvelopeSchema).max(PUSH_MAX_ACTIONS),
});
export type PushRequest = z.infer<typeof pushRequestSchema>;

export const pushResponseSchema = z.object({
  results: z.array(actionResultSchema),
});
export type PushResponse = z.infer<typeof pushResponseSchema>;

/** The push's answer as a device accepts it: see `receivedActionResultSchema`. */
export const receivedPushResponseSchema = pushResponseSchema.extend({
  results: z.array(receivedActionResultSchema),
});
export type ReceivedPushResponse = z.infer<typeof receivedPushResponseSchema>;

export const pullRequestSchema = z.object({
  person: z.object({ after: afterSchema }),
  crawls: z.array(z.object({ crawlId: idSchema, after: afterSchema })).max(PULL_MAX_CRAWLS),
});
export type PullRequest = z.infer<typeof pullRequestSchema>;

function feedPageSchema<C extends z.ZodType>(change: C) {
  return z.object({
    changes: z.array(change),
    position: z.number().int().nonnegative(),
    more: z.boolean(),
  });
}

export const personFeedPageSchema = feedPageSchema(personChangeSchema);
export const crawlFeedPageSchema = feedPageSchema(crawlChangeOnWireSchema);

export const crawlFeedResultSchema = z.union([
  crawlFeedPageSchema.extend({
    crawlId: idSchema,
    status: z.literal('ok'),
  }),
  z.object({ crawlId: idSchema, status: z.literal('unavailable') }),
]);
export type CrawlFeedResult = z.infer<typeof crawlFeedResultSchema>;

export const pullResponseSchema = z.object({
  person: personFeedPageSchema,
  crawls: z.array(crawlFeedResultSchema),
});
export type PullResponse = z.infer<typeof pullResponseSchema>;

const [okCrawlSchema, unavailableCrawlSchema] = crawlFeedResultSchema.options;

export const receivedCrawlFeedResultSchema = z.union([
  okCrawlSchema.extend({ changes: z.array(receivedCrawlChangeSchema) }),
  unavailableCrawlSchema,
]);
export type ReceivedCrawlFeedResult = z.infer<typeof receivedCrawlFeedResultSchema>;

/**
 * The pull's answer as a device accepts it: a change of a kind or a shape it does not know is
 * `skipped`, with its number. Everything else is as strict as in `pullResponseSchema`.
 */
export const receivedPullResponseSchema = pullResponseSchema.extend({
  person: personFeedPageSchema.extend({ changes: z.array(receivedPersonChangeSchema) }),
  crawls: z.array(receivedCrawlFeedResultSchema),
});
export type ReceivedPullResponse = z.infer<typeof receivedPullResponseSchema>;
