import { correctTime } from './clock-correction.js';

const NOW = new Date('2026-12-21T22:00:00.000Z');
const HOUR = 3_600_000;
const at = (ms: number) => new Date(NOW.getTime() + ms);

describe('correctTime', () => {
  it('a device 2 hours ahead is moved back 2 hours', () => {
    const happenedAt = at(2 * HOUR - 10 * 60_000);
    expect(correctTime(happenedAt, at(2 * HOUR), NOW)).toEqual(at(-10 * 60_000));
  });

  it('a device a day behind is moved forward a day', () => {
    const happenedAt = at(-24 * HOUR - 5 * 60_000);
    expect(correctTime(happenedAt, at(-24 * HOUR), NOW)).toEqual(at(-5 * 60_000));
  });

  it('a difference of 20 seconds changes nothing', () => {
    const happenedAt = at(-60_000);
    expect(correctTime(happenedAt, at(20_000), NOW)).toEqual(happenedAt);
    expect(correctTime(happenedAt, at(-20_000), NOW)).toEqual(happenedAt);
  });

  it("a corrected time is never after the server's now", () => {
    // Within the tolerance, a time in the future is not shifted but is still capped.
    expect(correctTime(at(20_000), at(10_000), NOW)).toEqual(NOW);
    // Shifted, and still after now: capped too.
    expect(correctTime(at(2 * HOUR + 60_000), at(2 * HOUR), NOW)).toEqual(NOW);
  });
});
