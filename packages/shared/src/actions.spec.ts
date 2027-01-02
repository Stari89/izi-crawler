import { describe, expect, it } from 'vitest';
import {
  ACTION_DEPENDS_ON_MAX,
  actionEnvelopeSchema,
  actionSchema,
  checkInActionSchema,
  REFUSALS,
  setNameActionSchema,
  startCrawlActionSchema,
} from './index';

const id = () => '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';
const happenedAt = '2026-12-21T10:00:00Z';

describe('actionSchema', () => {
  it('parses set-name and start-crawl', () => {
    expect(
      actionSchema.safeParse({ id: id(), type: 'set-name', happenedAt, name: 'Ana' }).success,
    ).toBe(true);
    expect(
      actionSchema.safeParse({ id: id(), type: 'start-crawl', happenedAt, crawlId: id() }).success,
    ).toBe(true);
  });
  it('refuses a 41 character name', () => {
    expect(
      actionSchema.safeParse({ id: id(), type: 'set-name', happenedAt, name: 'a'.repeat(41) })
        .success,
    ).toBe(false);
  });
  it('refuses a key the action does not have', () => {
    const setName = { id: id(), type: 'set-name', happenedAt, name: 'Ana' };
    const startCrawl = { id: id(), type: 'start-crawl', happenedAt, crawlId: id() };
    expect(setNameActionSchema.safeParse({ ...setName, extra: 1 }).success).toBe(false);
    expect(startCrawlActionSchema.safeParse({ ...startCrawl, extra: 1 }).success).toBe(false);
    expect(actionSchema.safeParse({ ...setName, crawlId: id() }).success).toBe(false);
    expect(actionSchema.safeParse({ ...startCrawl, name: 'Ana' }).success).toBe(false);
  });
  it('keeps dependsOn, and gives no key that was not sent', () => {
    const setName = { id: id(), type: 'set-name', happenedAt, name: 'Ana' };
    expect(actionSchema.parse({ ...setName, dependsOn: [id()] })).toEqual({
      ...setName,
      dependsOn: [id()],
    });
    expect(actionSchema.parse(setName)).toEqual(setName);
  });
});

describe('actionEnvelopeSchema', () => {
  it('accepts the most dependsOn and refuses one more, in the envelope and in an action', () => {
    const envelope = (n: number) => ({
      id: id(),
      type: 'set-name',
      happenedAt,
      dependsOn: Array.from({ length: n }, id),
    });
    expect(actionEnvelopeSchema.safeParse(envelope(ACTION_DEPENDS_ON_MAX)).success).toBe(true);
    expect(actionEnvelopeSchema.safeParse(envelope(ACTION_DEPENDS_ON_MAX + 1)).success).toBe(false);
    const setName = (n: number) => ({ ...envelope(n), name: 'Ana' });
    expect(actionSchema.safeParse(setName(ACTION_DEPENDS_ON_MAX)).success).toBe(true);
    expect(actionSchema.safeParse(setName(ACTION_DEPENDS_ON_MAX + 1)).success).toBe(false);
  });
  it('keeps the other keys of an unknown type', () => {
    const parsed = actionEnvelopeSchema.parse({
      id: id(),
      type: 'dance',
      happenedAt,
      steps: 3,
    });
    expect(parsed).toMatchObject({ type: 'dance', steps: 3 });
  });
  it('accepts a 64 character type and refuses 65', () => {
    const envelope = (type: string) =>
      actionEnvelopeSchema.safeParse({ id: id(), type, happenedAt });
    expect(envelope('a'.repeat(64)).success).toBe(true);
    expect(envelope('a'.repeat(65)).success).toBe(false);
  });
  it('refuses a type with a NUL character or a lone surrogate', () => {
    const envelope = (type: string) =>
      actionEnvelopeSchema.safeParse({ id: id(), type, happenedAt });
    expect(envelope(`set-name${String.fromCharCode(0)}`).success).toBe(false);
    expect(envelope(`set-name${String.fromCharCode(0xd83d)}`).success).toBe(false);
  });
});

describe('REFUSALS', () => {
  it('has the exact copy', () => {
    expect(REFUSALS.already_in_crawl).toBe('You are already in a crawl');
  });
});

describe('checkInActionSchema', () => {
  const place = { id: id(), name: 'Pri Mari', lat: 46.05, lng: 14.5, accuracyM: 10 };
  const checkIn = {
    id: id(),
    type: 'check-in',
    happenedAt,
    crawlId: id(),
    checkInId: id(),
    place,
    after: null,
  };
  it('parses a check-in, with and without a check-in before it', () => {
    expect(checkInActionSchema.parse(checkIn)).toEqual(checkIn);
    expect(
      checkInActionSchema.safeParse({ ...checkIn, after: id(), dependsOn: [id()] }).success,
    ).toBe(true);
  });
  it('is an action a device writes', () => {
    expect(actionSchema.parse(checkIn)).toEqual(checkIn);
    expect(actionSchema.safeParse({ ...checkIn, extra: 1 }).success).toBe(false);
  });
  it('is read by the envelope with its crawl at the top', () => {
    expect(actionEnvelopeSchema.parse(checkIn).crawlId).toBe(checkIn.crawlId);
  });
  it('refuses a missing part, an unknown key and a bad place', () => {
    expect(checkInActionSchema.safeParse({ ...checkIn, after: undefined }).success).toBe(false);
    expect(checkInActionSchema.safeParse({ ...checkIn, note: 'x' }).success).toBe(false);
    expect(checkInActionSchema.safeParse({ ...checkIn, crawlId: 'x' }).success).toBe(false);
    expect(checkInActionSchema.safeParse({ ...checkIn, checkInId: null }).success).toBe(false);
    for (const bad of [
      { ...place, name: '' },
      { ...place, lat: null },
      { ...place, extra: 1 },
      { ...place, id: 'x' },
    ]) {
      expect(checkInActionSchema.safeParse({ ...checkIn, place: bad }).success).toBe(false);
    }
  });
  it('has a reason for each of its refusals', () => {
    expect(REFUSALS.not_in_crawl).toBe('You are not in this crawl');
    expect(REFUSALS.crawl_ended).toBe('The crawl has ended');
    expect(REFUSALS.crawl_full).toBe('This crawl has too many check-ins');
  });
});
