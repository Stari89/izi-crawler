import { z } from 'zod';
import { nameSchema } from './identity';
import { crawlRecordSchema, letsInSchema, myCrawlRecordSchema } from './records';

export const endCrawlResponseSchema = z.object({ crawl: crawlRecordSchema });
export type EndCrawlResponse = z.infer<typeof endCrawlResponseSchema>;

/**
 * Leaving answers with the crawl as the leaver's own feed has it from then on: with `leftAt`, and
 * with `endedAt` when the last member left and the crawl ended with them.
 */
export const leaveCrawlResponseSchema = z.object({ crawl: myCrawlRecordSchema });
export type LeaveCrawlResponse = z.infer<typeof leaveCrawlResponseSchema>;

/**
 * What an admin changes of a crawl that is on. A key that is left out stays as it is. `name` is
 * null for the name made from the start, or 1 to 40 characters after trimming, as a person's.
 */
export const crawlSettingsRequestSchema = z.strictObject({
  name: nameSchema.nullable().optional(),
  letsIn: letsInSchema.optional(),
});
export type CrawlSettingsRequest = z.infer<typeof crawlSettingsRequestSchema>;

export const crawlSettingsResponseSchema = z.object({});
export type CrawlSettingsResponse = z.infer<typeof crawlSettingsResponseSchema>;

/** Removing a member, making a member an admin and stepping down answer with nothing. */
export const removeMemberResponseSchema = z.object({});
export type RemoveMemberResponse = z.infer<typeof removeMemberResponseSchema>;

export const makeAdminResponseSchema = z.object({});
export type MakeAdminResponse = z.infer<typeof makeAdminResponseSchema>;

export const stepDownResponseSchema = z.object({});
export type StepDownResponse = z.infer<typeof stepDownResponseSchema>;
