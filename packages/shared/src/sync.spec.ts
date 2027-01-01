import { describe, expect, it } from 'vitest';
import {
  PULL_MAX_CRAWLS,
  PUSH_MAX_ACTIONS,
  crawlChangeSchema,
  personChangeSchema,
  receivedPersonChangeSchema,
  pullRequestSchema,
  pullResponseSchema,
  pushRequestSchema,
  receivedPullResponseSchema,
  receivedPushResponseSchema,
} from './index';

const id = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';
const action = { id, type: 'set-name', happenedAt: '2026-12-21T10:00:00Z' };

describe('pushRequestSchema', () => {
  const push = (n: number) => ({
    sentAt: '2026-12-21T10:00:00Z',
    actions: Array.from({ length: n }, () => action),
  });
  it('accepts the maximum and refuses one more', () => {
    expect(pushRequestSchema.safeParse(push(PUSH_MAX_ACTIONS)).success).toBe(true);
    expect(pushRequestSchema.safeParse(push(PUSH_MAX_ACTIONS + 1)).success).toBe(false);
  });
});

describe('pullRequestSchema', () => {
  const pull = (n: number, after = 0) => ({
    person: { after: 0 },
    crawls: Array.from({ length: n }, () => ({ crawlId: id, after })),
  });
  it('refuses too many crawls and a negative after', () => {
    expect(pullRequestSchema.safeParse(pull(PULL_MAX_CRAWLS)).success).toBe(true);
    expect(pullRequestSchema.safeParse(pull(PULL_MAX_CRAWLS + 1)).success).toBe(false);
    expect(pullRequestSchema.safeParse(pull(1, -1)).success).toBe(false);
  });
});

describe('personChangeSchema', () => {
  it('parses a record change and a gone change', () => {
    expect(
      personChangeSchema.safeParse({
        seq: 1,
        kind: 'profile',
        id,
        record: { personId: id, name: null },
      }).success,
    ).toBe(true);
    expect(personChangeSchema.safeParse({ seq: 2, kind: 'crawl', id, gone: true }).success).toBe(
      true,
    );
  });
  it('reads a crawl record written before leaving existed as one that was not left', () => {
    const record = { id, name: null, startedAt: '2026-12-21T10:00:00Z', endedAt: null };
    const old = personChangeSchema.parse({ seq: 3, kind: 'crawl', id, record });
    expect(old).toEqual({ seq: 3, kind: 'crawl', id, record: { ...record, leftAt: null } });
    const left = { ...record, leftAt: '2026-12-21T11:00:00Z' };
    expect(personChangeSchema.parse({ seq: 4, kind: 'crawl', id, record: left })).toEqual({
      seq: 4,
      kind: 'crawl',
      id,
      record: left,
    });
    expect(
      personChangeSchema.safeParse({ seq: 5, kind: 'crawl', id, record: { ...record, leftAt: 7 } })
        .success,
    ).toBe(false);
  });
  it('parses a removal, which is never gone and is no change of a crawl’s feed', () => {
    const record = {
      crawlId: id,
      crawlName: null,
      crawlStartedAt: '2026-12-21T10:00:00Z',
      removedAt: '2026-12-21T11:00:00Z',
    };
    const change = { seq: 6, kind: 'removal', id, record };
    expect(personChangeSchema.parse(change)).toEqual(change);
    expect(personChangeSchema.safeParse({ seq: 7, kind: 'removal', id, gone: true }).success).toBe(
      false,
    );
    expect(
      personChangeSchema.safeParse({ ...change, record: { ...record, removedAt: undefined } })
        .success,
    ).toBe(false);
    expect(crawlChangeSchema.safeParse(change).success).toBe(false);
  });
  it('a device keeps a removal it can read, and skips one of a shape it does not know', () => {
    const record = {
      crawlId: id,
      crawlName: 'Friday',
      crawlStartedAt: '2026-12-21T10:00:00Z',
      removedAt: '2026-12-21T11:00:00Z',
    };
    const change = { seq: 6, kind: 'removal', id, record };
    expect(receivedPersonChangeSchema.parse(change)).toEqual(change);
    expect(
      receivedPersonChangeSchema.parse({ ...change, record: { crawlId: id, removedBy: id } }),
    ).toEqual({ seq: 6, skipped: true });
  });
  it('refuses kind member', () => {
    expect(personChangeSchema.safeParse({ seq: 2, kind: 'member', id, gone: true }).success).toBe(
      false,
    );
  });
});

describe('receivedPullResponseSchema', () => {
  const known = { seq: 1, kind: 'crawl', id, gone: true };
  const page = (...changes: unknown[]) => ({ changes, position: changes.length, more: false });
  const answer = (...changes: unknown[]) => ({
    person: page(...changes),
    crawls: [
      { crawlId: id, status: 'ok', ...page(...changes) },
      { crawlId: id, status: 'unavailable' },
    ],
  });

  it('keeps a known change and only the number of one it cannot read', () => {
    const unknownKind = { seq: 2, kind: 'photo', id, record: { size: 3 } };
    const brokenRecord = { seq: 3, kind: 'crawl', id, record: { id } };
    expect(receivedPullResponseSchema.parse(answer(known, unknownKind, brokenRecord))).toEqual(
      answer(known, { seq: 2, skipped: true }, { seq: 3, skipped: true }),
    );
  });
  it('a crawl change that was kept from the reader is its number alone, and a device moves past it', () => {
    const hidden = { seq: 2 };
    const sent = { ...answer(known, hidden), person: page(known) };
    expect(pullResponseSchema.parse(sent)).toEqual(sent);
    expect(receivedPullResponseSchema.parse(sent).crawls[0]).toMatchObject({
      changes: [known, { seq: 2, skipped: true }],
    });
    // The number alone: anything beside it is no hidden change. And never in a person's feed.
    const withMore = { ...answer(known, { seq: 2, kind: 'join-request' }), person: page(known) };
    expect(pullResponseSchema.safeParse(withMore).success).toBe(false);
    expect(pullResponseSchema.safeParse({ ...sent, person: page(hidden) }).success).toBe(false);
  });
  it('refuses a change with no usable number, in either feed', () => {
    for (const seq of [undefined, null, '2', -1, 1.5]) {
      const broken = answer(known, { ...known, seq });
      expect(receivedPullResponseSchema.safeParse(broken).success).toBe(false);
      expect(receivedPullResponseSchema.safeParse({ ...broken, person: page() }).success).toBe(
        false,
      );
    }
  });
  it('refuses a broken envelope and an unknown crawl status', () => {
    const good = answer(known);
    for (const broken of [
      { ...good, person: { ...good.person, more: undefined } },
      { ...good, person: { ...good.person, position: -1 } },
      { ...good, crawls: [{ crawlId: id, status: 'paused' }] },
    ]) {
      expect(receivedPullResponseSchema.safeParse(broken).success).toBe(false);
    }
  });
});

describe('receivedPushResponseSchema', () => {
  const parse = (result: object) =>
    receivedPushResponseSchema.safeParse({ results: [{ id, ...result }] });

  it('keeps an unknown refusal code, with or without a reason', () => {
    const refused = { status: 'refused', code: 'too_late' };
    expect(parse(refused).data).toEqual({ results: [{ id, ...refused }] });
    const withReason = { ...refused, reason: 'It is over' };
    expect(parse(withReason).data).toEqual({ results: [{ id, ...withReason }] });
  });
  it('refuses an unknown status, and a refusal with no code', () => {
    expect(parse({ status: 'postponed' }).success).toBe(false);
    expect(parse({ status: 'refused', reason: 'x' }).success).toBe(false);
    expect(parse({ status: 'refused', code: '', reason: 'x' }).success).toBe(false);
  });
});
