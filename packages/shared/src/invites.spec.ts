import { describe, expect, it } from 'vitest';
import {
  INVITE_CODE_ALPHABET,
  INVITE_CODE_LENGTH,
  crawlChangeSchema,
  crawlSettingsRequestSchema,
  inviteCodeSchema,
  lookUpInviteRequestSchema,
  lookUpInviteResponseSchema,
  parseInviteCode,
  personChangeSchema,
  receivedCrawlChangeSchema,
  tidyInviteCode,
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

describe('parseInviteCode', () => {
  it('reads a bare code however it was typed', () => {
    for (const typed of ['K7P2QX', 'k7p2qx', ' k7p-2qx ', 'K7P 2QX', 'k7p2qx\n']) {
      expect(parseInviteCode(typed), typed).toBe('K7P2QX');
    }
  });
  it('reads the web link and the app link', () => {
    for (const link of [
      'https://staging.example.org/join/K7P2QX',
      'http://192.0.2.5:8081/join/k7p2qx',
      'https://example.org/join/K7P2QX/',
      'https://example.org/join/K7P2QX?fixture=named#top',
      'izicrawler://join/K7P2QX',
      'exp://192.0.2.5:8081/--/join/K7P2QX',
      '  https://example.org/join/K7P2QX  ',
    ]) {
      expect(parseInviteCode(link), link).toBe('K7P2QX');
    }
  });
  it('is null for anything else', () => {
    for (const bad of [
      '',
      'K7P2Q',
      'K7P2QXZ',
      'K7P2Q0',
      'https://example.org/join/',
      'https://example.org/join/K7P2Q0',
      'https://example.org/notjoin/K7P2QX',
      'https://example.org/join/K7P2QX/more',
      'https://example.org/K7P2QX',
      'https://join/',
    ]) {
      expect(parseInviteCode(bad), bad).toBeNull();
    }
  });

  it('takes a link as people paste it', () => {
    for (const text of [
      'web.example.org/join/ABC234',
      'www.web.example.org/join/abc234',
      'https://web.example.org/join/ABC234.',
      'Join: https://web.example.org/join/ABC234',
      'Come along! https://web.example.org/join/ABC234 :)',
      '(https://web.example.org/join/ABC234)',
    ]) {
      expect(parseInviteCode(text)).toBe('ABC234');
    }
  });

  it('still refuses text that only looks like one', () => {
    for (const text of [
      'web.example.org/rejoin/ABC234',
      'web.example.org/#/join/ABC234',
      'web.example.org/?u=/join/ABC234',
      'join/ABC23',
      'two words ABC234',
    ]) {
      expect(parseInviteCode(text)).toBeNull();
    }
  });

  it('takes a whole link whose code has a space or a line break in it', () => {
    expect(parseInviteCode('https://web.example.org/join/k7p 2qx')).toBe('K7P2QX');
    expect(parseInviteCode('https://web.example.org/join/\nK7P2QX')).toBe('K7P2QX');
  });
});

describe('tidyInviteCode', () => {
  it('upper-cases and drops spaces and dashes, and nothing else', () => {
    expect(tidyInviteCode(' k7p-2q x0!')).toBe('K7P2QX0!');
  });
});
