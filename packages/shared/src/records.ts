import { z } from 'zod';
import { idSchema, timeSchema } from './ids';

export const profileRecordSchema = z.object({
  personId: idSchema,
  name: z.string().nullable(),
});
export type ProfileRecord = z.infer<typeof profileRecordSchema>;

export const crawlRecordSchema = z.object({
  id: idSchema,
  name: z.string().nullable(),
  startedAt: timeSchema,
  endedAt: timeSchema.nullable(),
});
export type CrawlRecord = z.infer<typeof crawlRecordSchema>;

export const memberRecordSchema = z.object({
  crawlId: idSchema,
  personId: idSchema,
  name: z.string().nullable(),
  isAdmin: z.boolean(),
  joinedAt: timeSchema,
});
export type MemberRecord = z.infer<typeof memberRecordSchema>;

const seqSchema = z.number().int().nonnegative();

export const personChangeSchema = z.union([
  z.object({
    seq: seqSchema,
    kind: z.literal('profile'),
    id: idSchema,
    record: profileRecordSchema,
  }),
  z.object({
    seq: seqSchema,
    kind: z.literal('crawl'),
    id: idSchema,
    record: crawlRecordSchema,
  }),
  z.object({
    seq: seqSchema,
    kind: z.enum(['profile', 'crawl']),
    id: idSchema,
    gone: z.literal(true),
  }),
]);
export type PersonChange = z.infer<typeof personChangeSchema>;

export const crawlChangeSchema = z.union([
  z.object({
    seq: seqSchema,
    kind: z.literal('crawl'),
    id: idSchema,
    record: crawlRecordSchema,
  }),
  z.object({
    seq: seqSchema,
    kind: z.literal('member'),
    id: idSchema,
    record: memberRecordSchema,
  }),
  z.object({
    seq: seqSchema,
    kind: z.enum(['crawl', 'member']),
    id: idSchema,
    gone: z.literal(true),
  }),
]);
export type CrawlChange = z.infer<typeof crawlChangeSchema>;
