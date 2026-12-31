import { describe, expect, it } from 'vitest';
import { unnamedCrawlName } from './index';

// 18 Dec 2026 is a Friday.
describe('unnamedCrawlName', () => {
  it.each([
    ['2026-12-18T05:00:00.000Z', 'Friday morning'],
    ['2026-12-18T11:59:59.999Z', 'Friday morning'],
    ['2026-12-18T12:00:00.000Z', 'Friday afternoon'],
    ['2026-12-18T16:59:59.999Z', 'Friday afternoon'],
    ['2026-12-18T17:00:00.000Z', 'Friday night'],
    ['2026-12-18T23:59:59.999Z', 'Friday night'],
    ['2026-12-19T00:00:00.000Z', 'Friday night'],
    ['2026-12-19T01:30:00.000Z', 'Friday night'],
    ['2026-12-19T04:59:59.999Z', 'Friday night'],
    ['2026-12-19T05:00:00.000Z', 'Saturday morning'],
    ['2026-12-20T02:00:00.000Z', 'Saturday night'],
    ['2026-12-21T03:00:00.000Z', 'Sunday night'],
  ])('names %s on a UTC clock "%s"', (startedAt, name) => {
    expect(unnamedCrawlName(startedAt, 0)).toBe(name);
  });

  it('uses the clock where it is shown, not UTC', () => {
    // 23:30 UTC on Friday is 01:30 on Saturday two hours east: still Friday night.
    expect(unnamedCrawlName('2026-12-18T23:30:00.000Z', 120)).toBe('Friday night');
    // 03:30 UTC on Saturday is 05:30 there: the morning has begun.
    expect(unnamedCrawlName('2026-12-19T03:30:00.000Z', 120)).toBe('Saturday morning');
    // 02:00 UTC on Saturday is 18:00 on Friday eight hours west.
    expect(unnamedCrawlName('2026-12-19T02:00:00.000Z', -480)).toBe('Friday night');
    // 09:00 UTC on Friday is 04:00 five hours west: Thursday's night.
    expect(unnamedCrawlName('2026-12-18T09:00:00.000Z', -300)).toBe('Thursday night');
  });

  it('reads a time with an offset of its own', () => {
    expect(unnamedCrawlName('2026-12-18T22:10:00+01:00', 60)).toBe('Friday night');
  });

  it('refuses what is not a time', () => {
    expect(() => unnamedCrawlName('soon', 0)).toThrow('Not a time');
  });
});
