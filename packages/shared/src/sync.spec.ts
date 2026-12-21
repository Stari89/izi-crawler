import { describe, expect, it } from 'vitest';
import {
  PULL_MAX_CRAWLS,
  PUSH_MAX_ACTIONS,
  personChangeSchema,
  pullRequestSchema,
  pushRequestSchema,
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
  it('refuses kind member', () => {
    expect(personChangeSchema.safeParse({ seq: 2, kind: 'member', id, gone: true }).success).toBe(
      false,
    );
  });
});
