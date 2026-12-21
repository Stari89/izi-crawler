import { now, nowIso, resetClock, setClock } from './clock';

afterEach(resetClock);

describe('clock', () => {
  it('returns the pinned time from now() and nowIso()', () => {
    setClock(() => new Date('2026-12-21T10:30:00.123Z'));
    expect(now().getTime()).toBe(Date.parse('2026-12-21T10:30:00.123Z'));
    expect(nowIso()).toBe('2026-12-21T10:30:00.123Z');
    expect(nowIso().endsWith('Z')).toBe(true);
  });

  it('returns the real time after resetClock', () => {
    setClock(() => new Date('2000-01-01T00:00:00.000Z'));
    resetClock();
    const before = Date.now();
    const t = now().getTime();
    expect(t).toBeGreaterThanOrEqual(before);
    expect(t).toBeLessThanOrEqual(Date.now());
  });
});
