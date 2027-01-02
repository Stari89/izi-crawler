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

/**
 * A crawl as its person's own feed has it: the crawl's record, and when this person left it
 * (null for a member, and again for someone who was let back in). The records written before
 * leaving existed have no `leftAt`, so it has a default: a feed is read from its start for ever.
 */
export const myCrawlRecordSchema = crawlRecordSchema.extend({
  leftAt: timeSchema.nullable().default(null),
});
export type MyCrawlRecord = z.infer<typeof myCrawlRecordSchema>;

export const memberRecordSchema = z.object({
  crawlId: idSchema,
  personId: idSchema,
  name: z.string().nullable(),
  isAdmin: z.boolean(),
  joinedAt: timeSchema,
});
export type MemberRecord = z.infer<typeof memberRecordSchema>;

export const letsInSchema = z.enum(['admins', 'members']);
export type LetsIn = z.infer<typeof letsInSchema>;

/**
 * What only members may have of a crawl, so a kind of its own: the invite code (null once the
 * crawl has ended), who lets people in, and the starter's name as it was when this was written.
 */
export const crawlDetailsRecordSchema = z.object({
  crawlId: idSchema,
  inviteCode: z.string().nullable(),
  letsIn: letsInSchema,
  startedByName: z.string().nullable(),
});
export type CrawlDetailsRecord = z.infer<typeof crawlDetailsRecordSchema>;

/**
 * A request to join as the crawl's members get it, in the crawl's feed. It has no person ID:
 * nothing on a device needs it. `removedEarlier` says the person was removed from this crawl
 * before, so only an admin may answer.
 */
export const crawlJoinRequestRecordSchema = z.object({
  id: idSchema,
  crawlId: idSchema,
  name: z.string(),
  askedAt: timeSchema,
  removedEarlier: z.boolean(),
});
export type CrawlJoinRequestRecord = z.infer<typeof crawlJoinRequestRecordSchema>;

/** `'let-in'` and `'ended'` are a request's last record: the server has no row for it by then. */
export const joinRequestStatusSchema = z.enum(['waiting', 'declined', 'let-in', 'ended']);
export type JoinRequestStatus = z.infer<typeof joinRequestStatusSchema>;

/**
 * A person's own request to join, in their own feed. It is all that someone who is not a member
 * gets of the crawl: its name (and the start an unnamed crawl's name is made from), who started
 * it, how many are in it, who answers, and the code they typed. Nothing of the crawl's feed.
 */
export const myJoinRequestRecordSchema = z.object({
  id: idSchema,
  crawlId: idSchema,
  code: z.string(),
  crawlName: z.string().nullable(),
  crawlStartedAt: timeSchema,
  startedByName: z.string().nullable(),
  memberCount: z.number().int().nonnegative(),
  answeredBy: letsInSchema,
  status: joinRequestStatusSchema,
  askedAt: timeSchema,
});
export type MyJoinRequestRecord = z.infer<typeof myJoinRequestRecordSchema>;

/**
 * What a person who was removed from a crawl is told, in their own feed, with the crawl's record
 * gone: which crawl it was, by the name it had then (and the start an unnamed crawl's name is
 * made from), and when. It is all they keep of the crawl. Its ID is the crawl's, and it is never
 * gone: someone who is removed a second time gets a second record, with its own `removedAt`.
 */
export const removalRecordSchema = z.object({
  crawlId: idSchema,
  crawlName: z.string().nullable(),
  crawlStartedAt: timeSchema,
  removedAt: timeSchema,
});
export type RemovalRecord = z.infer<typeof removalRecordSchema>;

/**
 * A place the crawl stopped at: a name and, when the device that made it could read one, a
 * position. It never changes but for its merge mark: `sameAs` says this place counts as that one,
 * and `sameAsCheckInId` which check-in's hint was merged. Both have a default, so the records
 * written before merging existed are read as not merged. `source` is plain text, not a list: a
 * place from a source an app has not heard of must still draw its stop.
 */
export const placeRecordSchema = z.object({
  id: idSchema,
  crawlId: idSchema,
  name: z.string(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  source: z.string(),
  sourceId: z.string().nullable(),
  sameAs: idSchema.nullable().default(null),
  sameAsCheckInId: idSchema.nullable().default(null),
});
export type PlaceRecord = z.infer<typeof placeRecordSchema>;

/**
 * A check-in: who said the crew is at which place, and when, by the server's clock. `name` is the
 * person's name as it was when the check-in was accepted. Both are null once the person has
 * deleted their data.
 */
export const checkInRecordSchema = z.object({
  id: idSchema,
  crawlId: idSchema,
  placeId: idSchema,
  personId: idSchema.nullable(),
  name: z.string().nullable(),
  happenedAt: timeSchema,
});
export type CheckInRecord = z.infer<typeof checkInRecordSchema>;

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
    record: myCrawlRecordSchema,
  }),
  z.object({
    seq: seqSchema,
    kind: z.literal('join-request'),
    id: idSchema,
    record: myJoinRequestRecordSchema,
  }),
  z.object({
    seq: seqSchema,
    kind: z.literal('removal'),
    id: idSchema,
    record: removalRecordSchema,
  }),
  // A `removal` record is never gone.
  z.object({
    seq: seqSchema,
    kind: z.enum(['profile', 'crawl', 'join-request']),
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
    kind: z.literal('crawl-details'),
    id: idSchema,
    record: crawlDetailsRecordSchema,
  }),
  z.object({
    seq: seqSchema,
    kind: z.literal('join-request'),
    id: idSchema,
    record: crawlJoinRequestRecordSchema,
  }),
  z.object({
    seq: seqSchema,
    kind: z.literal('place'),
    id: idSchema,
    record: placeRecordSchema,
  }),
  z.object({
    seq: seqSchema,
    kind: z.literal('check-in'),
    id: idSchema,
    record: checkInRecordSchema,
  }),
  // A `crawl-details` record is never gone: ending writes it again with no code. A `place` is
  // never gone either: it goes with its crawl. A `check-in` is gone when it was undone.
  z.object({
    seq: seqSchema,
    kind: z.enum(['crawl', 'member', 'join-request', 'check-in']),
    id: idSchema,
    gone: z.literal(true),
  }),
]);
export type CrawlChange = z.infer<typeof crawlChangeSchema>;

/**
 * A change of a crawl's feed that is not this reader's to have: a request to join that they may
 * not answer. Only its number is sent, so the numbers a reader gets still have no gap. A device
 * moves past it like a change it cannot read (`skippedChangeSchema`), so every version of the
 * app takes it.
 */
export const hiddenChangeSchema = z.strictObject({ seq: seqSchema });
export type HiddenChange = z.infer<typeof hiddenChangeSchema>;

/** A crawl's feed as one reader gets it. */
export const crawlChangeOnWireSchema = z.union([crawlChangeSchema, hiddenChangeSchema]);
export type CrawlChangeOnWire = z.infer<typeof crawlChangeOnWireSchema>;

// What a device accepts from a server that may be newer than its app: a change it cannot read
// keeps only its number, so the feed can move past it. The API checks nothing with these.
const skippedChangeSchema = z
  .object({ seq: seqSchema })
  .transform(({ seq }) => ({ seq, skipped: true as const }));

export const receivedPersonChangeSchema = z.union([personChangeSchema, skippedChangeSchema]);
export type ReceivedPersonChange = z.infer<typeof receivedPersonChangeSchema>;

export const receivedCrawlChangeSchema = z.union([crawlChangeSchema, skippedChangeSchema]);
export type ReceivedCrawlChange = z.infer<typeof receivedCrawlChangeSchema>;
