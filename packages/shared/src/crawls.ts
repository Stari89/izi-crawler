import { z } from 'zod';
import { crawlRecordSchema } from './records';

export const endCrawlResponseSchema = z.object({ crawl: crawlRecordSchema });
export type EndCrawlResponse = z.infer<typeof endCrawlResponseSchema>;
