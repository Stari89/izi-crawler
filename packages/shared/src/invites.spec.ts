import { describe, expect, it } from 'vitest';
import {
  INVITE_CODE_ALPHABET,
  INVITE_CODE_LENGTH,
  crawlChangeSchema,
  crawlSettingsRequestSchema,
  inviteCodeSchema,
  lookUpInviteRequestSchema,
  lookUpInviteResponseSchema,
  personChangeSchema,
  receivedCrawlChangeSchema,
} from './index';

const id = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';

describe('the invite code', () => {
  it('is 6 characters from 32, with none that reads as another', () => {
    expect(INVITE_CODE_LENGTH).toBe(6);
    expect(INVITE_CODE_ALPHABET).toHaveLength(32);
    expect(new Set(INVITE_CODE_ALPHABET).size).toBe(32);
    for (const confusing of '01IO') expect(INVITE_CODE_ALPHABET).not.toContain(confusing);
  });
  it('parses a code and refuses every other shape', () => {
    expect(inviteCodeSchema.parse('K7P2QX')).toBe('K7P2QX');
    for (const bad of ['K7P2Q', 'K7P2QXZ', 'k7p2qx', 'K7P2Q0', 'K7P2QI', 'K7P 2Q', '', 7, null]) {
      expect(inviteCodeSchema.safeParse(bad).success, String(bad)).toBe(false);
    }
  });
});

describe('lookUpInviteRequestSchema', () => {
  it('takes a code and nothing else', () => {
    expect(lookUpInviteRequestSchema.parse({ code: 'K7P2QX' })).toEqual({ code: 'K7P2QX' });
    expect(lookUpInviteRequestSchema.safeParse({}).success).toBe(false);
    expect(lookUpInviteRequestSchema.safeParse({ code: 'K7P2QX', crawlId: id }).success).toBe(
      false,
    );
  });
});

describe('lookUpInviteResponseSchema', () => {
  it('parses the card of a named and of an unnamed crawl', () => {
    const crawl = {
      name: null,
      startedAt: '2027-01-01T20:00:00.000Z',
      startedByName: null,
      memberCount: 1,
    };
    expect(lookUpInviteResponseSchema.parse({ crawl })).toEqual({ crawl });
    const named = { ...crawl, name: 'Stag night', startedByName: 'Ana', memberCount: 4 };
    expect(lookUpInviteResponseSchema.parse({ crawl: named })).toEqual({ crawl: named });
  });
});

describe('crawlSettingsRequestSchema', () => {
  it('takes a name, no name, who lets people in, or nothing', () => {
    expect(crawlSettingsRequestSchema.parse({})).toEqual({});
    expect(crawlSettingsRequestSchema.parse({ name: '  Stag night ' })).toEqual({
      name: 'Stag night',
    });
    expect(crawlSettingsRequestSchema.parse({ name: null })).toEqual({ name: null });
    expect(crawlSettingsRequestSchema.parse({ letsIn: 'members' })).toEqual({ letsIn: 'members' });
    expect(crawlSettingsRequestSchema.parse({ name: 'x'.repeat(40), letsIn: 'admins' })).toEqual({
      name: 'x'.repeat(40),
      letsIn: 'admins',
    });
  });
  it('refuses a name of the wrong length, another answer and an unknown key', () => {
    for (const bad of [
      { name: '' },
      { name: '   ' },
      { name: 'x'.repeat(41) },
      { name: 7 },
      { letsIn: 'everyone' },
      { letsIn: null },
      { name: 'Ana', endedAt: null },
    ]) {
      expect(crawlSettingsRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('the crawl-details change', () => {
  const record = { crawlId: id, inviteCode: 'K7P2QX', letsIn: 'admins', startedByName: 'Ana' };
  const change = { seq: 3, kind: 'crawl-details', id, record };

  it('is a change of the crawl’s feed, with a code or with none', () => {
    expect(crawlChangeSchema.parse(change)).toEqual(change);
    const ended = { ...change, record: { ...record, inviteCode: null, startedByName: null } };
    expect(crawlChangeSchema.parse(ended)).toEqual(ended);
  });
  it('is never gone, and is no change of a person’s feed', () => {
    expect(
      crawlChangeSchema.safeParse({ seq: 3, kind: 'crawl-details', id, gone: true }).success,
    ).toBe(false);
    expect(personChangeSchema.safeParse(change).success).toBe(false);
  });
  it('a device keeps only the number of one it cannot read', () => {
    const newer = { ...change, record: { ...record, letsIn: 'observers' } };
    expect(receivedCrawlChangeSchema.parse(newer)).toEqual({ seq: 3, skipped: true });
    expect(receivedCrawlChangeSchema.parse(change)).toEqual(change);
  });
});
