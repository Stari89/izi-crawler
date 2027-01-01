import { z } from 'zod';
import { nameSchema } from './identity';
import { crawlRecordSchema, letsInSchema } from './records';

export const endCrawlResponseSchema = z.object({ crawl: crawlRecordSchema });
export type EndCrawlResponse = z.infer<typeof endCrawlResponseSchema>;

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
