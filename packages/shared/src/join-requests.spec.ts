import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  API_ERROR_CODES,
  JOIN_REQUESTS_WAITING_MAX,
  answerJoinRequestSchema,
  askToJoinRequestSchema,
  askToJoinResponseSchema,
  crawlChangeSchema,
  crawlJoinRequestRecordSchema,
  myJoinRequestRecordSchema,
  personChangeSchema,
  receivedCrawlChangeSchema,
  receivedPersonChangeSchema,
} from './index';

const id = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';
const crawlId = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c';
const at = '2027-01-01T20:00:00.000Z';

const mine = {
  id,
  crawlId,
  code: 'K7P2QX',
  crawlName: null,
  crawlStartedAt: at,
  startedByName: 'Ana',
  memberCount: 3,
  answeredBy: 'admins',
  status: 'waiting',
  askedAt: at,
};
const theirs = { id, crawlId, name: 'Borut', askedAt: at, removedEarlier: false };

describe('asking to join', () => {
  it('takes a request ID and a code, and nothing else', () => {
    const body = { requestId: id, code: 'K7P2QX' };
    expect(askToJoinRequestSchema.parse(body)).toEqual(body);
    expect(askToJoinRequestSchema.safeParse({ code: 'K7P2QX' }).success).toBe(false);
    expect(askToJoinRequestSchema.safeParse({ requestId: id }).success).toBe(false);
    expect(askToJoinRequestSchema.safeParse({ ...body, code: 'k7p2qx' }).success).toBe(false);
    expect(askToJoinRequestSchema.safeParse({ ...body, requestId: 'x' }).success).toBe(false);
    expect(askToJoinRequestSchema.safeParse({ ...body, crawlId }).success).toBe(false);
  });
  it('answers with the record of the person’s own feed', () => {
    expect(askToJoinResponseSchema.parse({ request: mine })).toEqual({ request: mine });
  });
  it('twenty requests may wait in one crawl', () => {
    expect(JOIN_REQUESTS_WAITING_MAX).toBe(20);
  });
});

describe('answering a request', () => {
  it('is let-in or decline, and nothing else', () => {
    expect(answerJoinRequestSchema.parse({ answer: 'let-in' })).toEqual({ answer: 'let-in' });
    expect(answerJoinRequestSchema.parse({ answer: 'decline' })).toEqual({ answer: 'decline' });
    for (const bad of [{}, { answer: 'yes' }, { answer: 'let-in', personId: id }]) {
      expect(answerJoinRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('the join-request records', () => {
  it('the person’s own record has every status, and no more keys than the spec allows', () => {
    for (const status of ['waiting', 'declined', 'let-in', 'ended']) {
      expect(myJoinRequestRecordSchema.parse({ ...mine, status })).toEqual({ ...mine, status });
    }
    expect(myJoinRequestRecordSchema.safeParse({ ...mine, status: 'cancelled' }).success).toBe(
      false,
    );
    expect(Object.keys(myJoinRequestRecordSchema.shape).sort()).toEqual(
      [
        'answeredBy',
        'askedAt',
        'code',
        'crawlId',
        'crawlName',
        'crawlStartedAt',
        'id',
        'memberCount',
        'startedByName',
        'status',
      ].sort(),
    );
  });
  it('the crawl’s record has the name and no person ID', () => {
    expect(crawlJoinRequestRecordSchema.parse(theirs)).toEqual(theirs);
    expect(Object.keys(crawlJoinRequestRecordSchema.shape)).not.toContain('personId');
  });
  it('each feed takes its own record, and a gone', () => {
    const person = { seq: 4, kind: 'join-request', id, record: mine };
    const crawl = { seq: 4, kind: 'join-request', id, record: theirs };
    const gone = { seq: 5, kind: 'join-request', id, gone: true };
    expect(personChangeSchema.parse(person)).toEqual(person);
    expect(crawlChangeSchema.parse(crawl)).toEqual(crawl);
    expect(personChangeSchema.parse(gone)).toEqual(gone);
    expect(crawlChangeSchema.parse(gone)).toEqual(gone);
    // Neither feed takes the other's record.
    expect(personChangeSchema.safeParse({ ...person, record: theirs }).success).toBe(false);
    expect(crawlChangeSchema.safeParse({ ...crawl, record: mine }).success).toBe(false);
  });
  it('a device with a newer server skips a record with a shape it does not know', () => {
    const newer = { seq: 4, kind: 'join-request', id, record: { ...mine, status: 'expired' } };
    expect(receivedPersonChangeSchema.parse(newer)).toEqual({ seq: 4, skipped: true });
  });
  it('a device from before this kind skips its records and its gones, in both feeds', () => {
    // The unions as they were before `join-request`: a device that has not been updated.
    const seq = z.number().int().nonnegative();
    const skipped = z.object({ seq }).transform((one) => ({ seq: one.seq, skipped: true }));
    const uuid = z.uuidv7();
    const olderPerson = z.union([
      z.object({ seq, kind: z.enum(['profile', 'crawl']), id: uuid, record: z.object({}) }),
      z.object({ seq, kind: z.enum(['profile', 'crawl']), id: uuid, gone: z.literal(true) }),
      skipped,
    ]);
    const olderCrawl = z.union([
      z.object({
        seq,
        kind: z.enum(['crawl', 'member', 'crawl-details']),
        id: uuid,
        record: z.object({}),
      }),
      z.object({ seq, kind: z.enum(['crawl', 'member']), id: uuid, gone: z.literal(true) }),
      skipped,
    ]);
    const gone = { seq: 5, kind: 'join-request', id, gone: true };
    for (const older of [olderPerson, olderCrawl]) {
      expect(older.parse({ seq: 4, kind: 'join-request', id, record: mine })).toEqual({
        seq: 4,
        skipped: true,
      });
      expect(older.parse(gone)).toEqual({ seq: 5, skipped: true });
    }
    // And this version still reads what it read before.
    expect(receivedCrawlChangeSchema.parse({ seq: 5, kind: 'member', id, gone: true })).toEqual({
      seq: 5,
      kind: 'member',
      id,
      gone: true,
    });
  });
});

describe('the error codes of join requests', () => {
  it('are in the shared list', () => {
    for (const code of [
      'name_required',
      'already_in_crawl',
      'request_open',
      'requests_full',
      'request_gone',
    ]) {
      expect(API_ERROR_CODES).toContain(code);
    }
  });
});
