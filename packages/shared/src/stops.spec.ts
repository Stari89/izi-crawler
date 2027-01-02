import { describe, expect, it } from 'vitest';
import {
  type StopCheckIn,
  type StopPlace,
  compareCheckIns,
  followMergeMarks,
  stopOf,
  whoCheckedIn,
  workOutStops,
} from './index';

const uuid = (n: number) => `0190a1b2-c3d4-7e5f-8a6b-${n.toString(16).padStart(12, '0')}`;
const [ANA, BORUT, CENE] = [uuid(0xa1), uuid(0xb1), uuid(0xc1)];
const [MARA, KLET, BAR] = [uuid(0x101), uuid(0x102), uuid(0x103)];
const at = (minute: number) => `2027-01-02T22:${String(minute).padStart(2, '0')}:00.000Z`;

const checkIn = (
  n: number,
  placeId: string,
  minute: number,
  personId: string | null = ANA,
): StopCheckIn => ({ id: uuid(n), placeId, personId, happenedAt: at(minute) });
const places = (...ids: string[]): StopPlace[] => ids.map((id) => ({ id, sameAs: null }));

/** The stops as place, check-in numbers: easy to read in a test. */
const shape = (checkIns: StopCheckIn[], ps: StopPlace[]) =>
  workOutStops(checkIns, ps).map((stop) => [stop.placeId, stop.checkIns.map((one) => one.id)]);

describe('workOutStops', () => {
  it('no check-ins, no stops', () => {
    expect(workOutStops([], places(MARA))).toEqual([]);
  });

  it('one stop: its first check-in made it, and it has not been left', () => {
    const first = checkIn(1, MARA, 10);
    const second = checkIn(2, MARA, 15, BORUT);
    expect(workOutStops([second, first], places(MARA))).toEqual([
      { id: first.id, placeId: MARA, checkIns: [first, second], arrivedAt: at(10), leftAt: null },
    ]);
  });

  it('two places: the first stop lasts until the second begins', () => {
    const stops = workOutStops([checkIn(1, MARA, 10), checkIn(2, KLET, 40)], places(MARA, KLET));
    expect(stops.map((stop) => [stop.placeId, stop.arrivedAt, stop.leftAt])).toEqual([
      [MARA, at(10), at(40)],
      [KLET, at(40), null],
    ]);
  });

  it('a return to an earlier place is a third stop', () => {
    const all = [checkIn(1, MARA, 10), checkIn(2, KLET, 20), checkIn(3, MARA, 30)];
    expect(shape(all, places(MARA, KLET))).toEqual([
      [MARA, [uuid(1)]],
      [KLET, [uuid(2)]],
      [MARA, [uuid(3)]],
    ]);
  });

  it('a late check-in starts a stop in the past', () => {
    const known = [checkIn(2, KLET, 20), checkIn(3, BAR, 30)];
    expect(shape([...known, checkIn(9, MARA, 5)], places(MARA, KLET, BAR))).toEqual([
      [MARA, [uuid(9)]],
      [KLET, [uuid(2)]],
      [BAR, [uuid(3)]],
    ]);
  });

  it('a late check-in elsewhere splits a stop', () => {
    const known = [checkIn(1, MARA, 10), checkIn(2, MARA, 30, BORUT)];
    expect(shape([...known, checkIn(9, KLET, 20, CENE)], places(MARA, KLET))).toEqual([
      [MARA, [uuid(1)]],
      [KLET, [uuid(9)]],
      [MARA, [uuid(2)]],
    ]);
  });

  it('a late check-in at the same place just before a stop becomes its first', () => {
    const known = [checkIn(1, KLET, 10), checkIn(5, MARA, 30)];
    const stops = workOutStops([...known, checkIn(9, MARA, 20, BORUT)], places(MARA, KLET));
    expect(stops.map((stop) => [stop.id, stop.arrivedAt])).toEqual([
      [uuid(1), at(10)],
      [uuid(9), at(20)],
    ]);
  });

  it('an undone check-in between two stops at one place joins them', () => {
    const all = [checkIn(1, MARA, 10), checkIn(2, KLET, 20), checkIn(3, MARA, 30)];
    const without = all.filter((one) => one.id !== uuid(2));
    expect(shape(without, places(MARA, KLET))).toEqual([[MARA, [uuid(1), uuid(3)]]]);
  });

  it('equal times are ordered by ID, as lower-case text, whatever order they come in', () => {
    const lower = { ...checkIn(0xab, MARA, 10), id: uuid(0xab).toUpperCase() };
    const higher = checkIn(0xac, KLET, 10);
    for (const all of [
      [lower, higher],
      [higher, lower],
    ]) {
      expect(workOutStops(all, places(MARA, KLET)).map((stop) => stop.placeId)).toEqual([
        MARA,
        KLET,
      ]);
    }
    expect(compareCheckIns(lower, higher)).toBeLessThan(0);
    expect(compareCheckIns(lower, lower)).toBe(0);
  });

  it('times are compared as moments, not as text', () => {
    const early = { ...checkIn(2, MARA, 10), happenedAt: '2027-01-02T22:10:00Z' };
    const late = { ...checkIn(1, KLET, 10), happenedAt: '2027-01-02T22:10:00.001Z' };
    expect(workOutStops([late, early], places(MARA, KLET)).map((stop) => stop.placeId)).toEqual([
      MARA,
      KLET,
    ]);
  });

  it('with its first check-in undone a stop goes on with the next one as its first', () => {
    const rest = [checkIn(2, MARA, 15, BORUT), checkIn(3, MARA, 20, CENE)];
    const [stop] = workOutStops(rest, places(MARA));
    expect([stop!.id, stop!.arrivedAt]).toEqual([uuid(2), at(15)]);
  });

  it('with its only check-in undone a stop is no stop', () => {
    expect(shape([checkIn(1, MARA, 10)], places(MARA, KLET))).toEqual([[MARA, [uuid(1)]]]);
    expect(shape([], places(MARA, KLET))).toEqual([]);
  });

  it('a check-in whose place is missing is left out until the place has come', () => {
    const all = [checkIn(1, MARA, 10), checkIn(2, KLET, 20), checkIn(3, MARA, 30)];
    expect(shape(all, places(MARA))).toEqual([[MARA, [uuid(1), uuid(3)]]]);
    expect(shape(all, places(MARA, KLET))).toHaveLength(3);
  });

  it('does not change what it was given', () => {
    const all = [checkIn(2, KLET, 20), checkIn(1, MARA, 10)];
    const copy = structuredClone(all);
    workOutStops(all, places(MARA, KLET));
    expect(all).toEqual(copy);
  });

  it('keeps whatever else a check-in carries', () => {
    const mine = { ...checkIn(1, MARA, 10), waiting: true };
    expect(workOutStops([mine], places(MARA))[0]!.checkIns[0]!.waiting).toBe(true);
  });

  describe('merged places', () => {
    const merged = (id: string, sameAs: string): StopPlace => ({ id, sameAs });

    it('a merge makes two stops next to each other one, at the first place', () => {
      const all = [checkIn(1, MARA, 10), checkIn(2, KLET, 12, BORUT)];
      expect(shape(all, [...places(MARA), merged(KLET, MARA)])).toEqual([
        [MARA, [uuid(1), uuid(2)]],
      ]);
    });

    it('holds for every visit to the merged place', () => {
      const all = [checkIn(1, MARA, 10), checkIn(2, BAR, 20), checkIn(3, KLET, 30)];
      expect(shape(all, [...places(MARA, BAR), merged(KLET, MARA)])).toEqual([
        [MARA, [uuid(1)]],
        [BAR, [uuid(2)]],
        [MARA, [uuid(3)]],
      ]);
    });

    it('a chain of two merges ends at the last place', () => {
      const all = [checkIn(1, MARA, 10), checkIn(2, KLET, 12), checkIn(3, BAR, 14)];
      expect(shape(all, [...places(MARA), merged(KLET, MARA), merged(BAR, KLET)])).toEqual([
        [MARA, [uuid(1), uuid(2), uuid(3)]],
      ]);
    });

    it('a loop of marks is no mark, and a chain into it ends where it enters', () => {
      const all = [checkIn(1, MARA, 10), checkIn(2, KLET, 12), checkIn(3, BAR, 14)];
      const looped = [merged(MARA, KLET), merged(KLET, MARA), merged(BAR, MARA)];
      expect(shape(all, looped)).toEqual([
        [MARA, [uuid(1)]],
        [KLET, [uuid(2)]],
        [MARA, [uuid(3)]],
      ]);
      expect(followMergeMarks([merged(MARA, MARA)]).get(MARA)).toBe(MARA);
    });

    it('a mark that names a place that is not there is no mark', () => {
      const all = [checkIn(1, MARA, 10), checkIn(2, KLET, 12)];
      expect(shape(all, [...places(MARA), merged(KLET, BAR)])).toEqual([
        [MARA, [uuid(1)]],
        [KLET, [uuid(2)]],
      ]);
    });

    it('an undone merge brings both stops back as they were', () => {
      const all = [checkIn(1, MARA, 10), checkIn(2, KLET, 12, BORUT)];
      const before = workOutStops(all, places(MARA, KLET));
      workOutStops(all, [...places(MARA), merged(KLET, MARA)]);
      expect(workOutStops(all, places(MARA, KLET))).toEqual(before);
      expect(before).toHaveLength(2);
    });

    it('a place with no mark at all counts as itself', () => {
      expect(followMergeMarks([{ id: MARA }]).get(MARA)).toBe(MARA);
    });
  });
});

describe('stopOf', () => {
  it('finds the stop that holds a check-in now, by any of its check-ins', () => {
    const all = [checkIn(1, MARA, 10), checkIn(2, MARA, 12, BORUT), checkIn(3, KLET, 20)];
    const stops = workOutStops(all, places(MARA, KLET));
    expect(stopOf(stops, uuid(2))?.id).toBe(uuid(1));
    expect(stopOf(stops, uuid(3).toUpperCase())?.id).toBe(uuid(3));
    expect(stopOf(stops, uuid(99))).toBeUndefined();
  });
});

describe('whoCheckedIn', () => {
  it('names each person once, by their first check-in there, and nobody each time', () => {
    const all = [
      checkIn(1, MARA, 10, ANA),
      checkIn(2, MARA, 11, BORUT),
      checkIn(3, MARA, 12, ANA),
      checkIn(4, MARA, 13, null),
      checkIn(5, MARA, 14, null),
    ];
    const [stop] = workOutStops(all, places(MARA));
    expect(whoCheckedIn(stop!).map((one) => one.id)).toEqual([uuid(1), uuid(2), uuid(4), uuid(5)]);
  });
});
