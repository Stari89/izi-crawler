import {
  buildStops,
  type CheckInRow,
  type PlaceRow,
  placesToCheckIn,
  SOMEONE,
  type StopsCrawl,
  stopWith,
} from './stops';

const ME = 'person-me';
const BEA = 'person-bea';
const CENE = 'person-cene';

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 31, 18, minutes)).toISOString();

const ON: StopsCrawl = { endedAt: null, leftAt: null };

const A: PlaceRow = { id: 'place-a', name: 'Pri Mari', same_as: null };
const B: PlaceRow = { id: 'place-b', name: 'Daktari', same_as: null };
const C: PlaceRow = { id: 'place-c', name: 'Union', same_as: null };
const PLACES = [A, B, C];

// A sent check-in of nobody; a test says what it needs.
function row(
  id: string,
  place: PlaceRow,
  minutes: number,
  over: Partial<CheckInRow> = {},
): CheckInRow {
  return {
    id,
    place_id: place.id,
    person_id: null,
    name: null,
    happened_at: at(minutes),
    pending_action_id: null,
    member_name: null,
    is_member: 0,
    status: null,
    refusal_reason: null,
    first_sent_at: null,
    ...over,
  };
}

const member = (personId: string, name: string | null): Partial<CheckInRow> => ({
  person_id: personId,
  name,
  member_name: name,
  is_member: 1,
});

const waiting = (actionId: string, firstSentAt: string | null = null): Partial<CheckInRow> => ({
  pending_action_id: actionId,
  status: 'waiting',
  first_sent_at: firstSentAt,
});

const refused = (actionId: string, reason: string | null): Partial<CheckInRow> => ({
  pending_action_id: actionId,
  status: 'refused',
  refusal_reason: reason,
});

const build = (rows: CheckInRow[], crawl: StopsCrawl = ON, places: PlaceRow[] = PLACES) =>
  buildStops(rows, places, crawl, ME);

describe('buildStops: the stops', () => {
  it('a crawl with no check-in has no stop', () => {
    expect(build([])).toEqual({ stops: [], current: null, refused: [] });
  });

  it('are oldest first, whatever order the rows come in, each with its place and times', () => {
    const { stops } = build([row('3', C, 30), row('1', A, 0), row('2', B, 10)]);
    expect(stops).toMatchObject([
      { id: '1', placeId: A.id, placeName: 'Pri Mari', arrivedAt: at(0), leftAt: at(10) },
      { id: '2', placeId: B.id, placeName: 'Daktari', arrivedAt: at(10), leftAt: at(30) },
      { id: '3', placeId: C.id, placeName: 'Union', arrivedAt: at(30), leftAt: null },
    ]);
  });

  it('two check-ins at the same time are ordered by their IDs', () => {
    const { stops } = build([row('2', B, 0), row('1', A, 0)]);
    expect(stops.map(({ placeId }) => placeId)).toEqual([A.id, B.id]);
  });

  it('the same place twice in a row is one stop; there, elsewhere and back is three', () => {
    expect(build([row('1', A, 0), row('2', A, 5)]).stops).toMatchObject([
      { id: '1', placeId: A.id, arrivedAt: at(0), leftAt: null },
    ]);
    const { stops } = build([row('1', A, 0), row('2', B, 5), row('3', A, 9)]);
    expect(stops.map(({ id, placeId }) => [id, placeId])).toEqual([
      ['1', A.id],
      ['2', B.id],
      ['3', A.id],
    ]);
  });

  it('a check-in whose place the device does not hold yet is in no stop', () => {
    const { stops } = build([row('1', A, 0), row('2', { ...B, id: 'unknown' }, 5)]);
    expect(stops).toMatchObject([{ id: '1', leftAt: null }]);
    expect(stops).toHaveLength(1);
  });

  it('a place marked as the same as another counts as that one', () => {
    const same: PlaceRow = { id: 'place-a2', name: 'Pri Mari 2', same_as: A.id };
    const { stops } = build([row('1', A, 0), row('2', same, 5), row('3', B, 9)], ON, [
      ...PLACES,
      same,
    ]);
    expect(stops).toMatchObject([
      { id: '1', placeId: A.id, placeName: 'Pri Mari', checkInPlaceId: same.id, leftAt: at(9) },
      { id: '3', placeId: B.id },
    ]);
    expect(stops).toHaveLength(2);
  });
});

describe('buildStops: the last stop', () => {
  const rows = [row('1', A, 0), row('2', B, 10)];

  it('of a crawl that is on is the current one, and has not been left', () => {
    const { stops, current } = build(rows);
    expect(stops.map(({ isCurrent, leftAt }) => [isCurrent, leftAt])).toEqual([
      [false, at(10)],
      [true, null],
    ]);
    expect(current).toBe(stops[1]);
  });

  it('of an ended crawl was left at the end, and no stop is current', () => {
    const { stops, current } = build(rows, { endedAt: at(50), leftAt: null });
    expect(stops.map(({ isCurrent, leftAt }) => [isCurrent, leftAt])).toEqual([
      [false, at(10)],
      [false, at(50)],
    ]);
    expect(current).toBeNull();
  });

  it('of a crawl the person left has no end, and no stop is current', () => {
    const { stops, current } = build(rows, { endedAt: null, leftAt: at(20) });
    expect(stops.map(({ isCurrent, leftAt }) => [isCurrent, leftAt])).toEqual([
      [false, at(10)],
      [false, null],
    ]);
    expect(current).toBeNull();
  });

  it('of a crawl the person left that has ended since was left at the end', () => {
    const { stops, current } = build(rows, { endedAt: at(50), leftAt: at(20) });
    expect(stops.at(-1)).toMatchObject({ isCurrent: false, leftAt: at(50) });
    expect(current).toBeNull();
  });
});

describe('buildStops: who was there', () => {
  it('each person once, in the order of their first check-in', () => {
    const { stops } = build([
      row('4', A, 9, member(BEA, 'Bea')),
      row('1', A, 0, member(BEA, 'Bea')),
      row('3', A, 5, member(ME, 'Ana')),
      row('2', A, 2, member(CENE, 'Cene')),
      row('5', A, 12, member(CENE, 'Cene')),
    ]);
    expect(stops).toHaveLength(1);
    expect(stops[0]!.people).toMatchObject([
      { checkInId: '1', personId: BEA, name: 'Bea', isMe: false },
      { checkInId: '2', personId: CENE, name: 'Cene', isMe: false },
      { checkInId: '3', personId: ME, name: 'Ana', isMe: true },
    ]);
  });

  it('a person is named again at a later stop', () => {
    const { stops } = build([
      row('1', A, 0, member(BEA, 'Bea')),
      row('2', B, 5, member(BEA, 'Bea')),
    ]);
    expect(stops.map(({ people }) => people.map(({ name }) => name))).toEqual([['Bea'], ['Bea']]);
  });

  it('a member has the name they have now, not the one the check-in was made under', () => {
    const { stops } = build([
      row('1', A, 0, { person_id: BEA, name: 'Bea', member_name: 'Beatrice', is_member: 1 }),
    ]);
    expect(stops[0]!.people).toMatchObject([{ name: 'Beatrice' }]);
  });

  it('someone who is no longer in the crew keeps the name the check-in was made under', () => {
    const { stops } = build([row('1', A, 0, { person_id: BEA, name: 'Bea', is_member: 0 })]);
    expect(stops[0]!.people).toMatchObject([
      { checkInId: '1', personId: BEA, name: 'Bea', isMe: false },
    ]);
  });

  it('nobody, or nobody with a name, is Someone: no name is made up', () => {
    const { stops } = build([
      // Its person deleted their data.
      row('1', A, 0),
      row('2', A, 1),
      // Not in the crew, and the check-in has no name.
      row('3', A, 2, { person_id: BEA, name: null, is_member: 0 }),
      // In the crew with no name.
      row('4', A, 3, member(CENE, null)),
    ]);
    expect(SOMEONE).toBe('Someone');
    expect(stops[0]!.people).toMatchObject([
      { checkInId: '1', personId: null, name: SOMEONE, hasName: false, isMe: false },
      // Two of nobody's stand apart: nothing says they are one person's.
      { checkInId: '2', personId: null, name: SOMEONE, hasName: false, isMe: false },
      { checkInId: '3', personId: BEA, name: SOMEONE, hasName: false, isMe: false },
      { checkInId: '4', personId: CENE, name: SOMEONE, hasName: false, isMe: false },
    ]);
  });

  it('has a name when the member has one now, or the check-in had one: whatever the person ID is', () => {
    const { stops } = build([
      // In the crew under a name; the check-in was made under none.
      row('1', A, 0, { person_id: BEA, name: null, member_name: 'Bea', is_member: 1 }),
      // In the crew with no name now: the name of the check-in does not stand in for it.
      row('2', A, 1, { person_id: CENE, name: 'Cene', member_name: null, is_member: 1 }),
      // No longer in the crew: the check-in's own name.
      row('3', A, 2, { person_id: 'person-dora', name: 'Dora', is_member: 0 }),
      // Nobody's, with a name all the same.
      row('4', A, 3, { name: 'Edo' }),
      // A name that is the word for nobody is a name.
      row('5', A, 4, { person_id: 'person-fani', name: SOMEONE, is_member: 0 }),
      // Me, with no name yet.
      row('6', A, 5, member(ME, null)),
    ]);
    expect(stops[0]!.people.map(({ name, hasName, isMe }) => [name, hasName, isMe])).toEqual([
      ['Bea', true, false],
      [SOMEONE, false, false],
      ['Dora', true, false],
      ['Edo', true, false],
      [SOMEONE, true, false],
      [SOMEONE, false, true],
    ]);
  });

  it("nobody's check-in is not mine, also when the device has no person", () => {
    const stops = buildStops([row('1', A, 0)], PLACES, ON, null).stops;
    expect(stops[0]).toMatchObject({ iAmHere: false, people: [{ isMe: false }] });
  });

  it('I am here at the stops I checked in at, sent or waiting, and at no other', () => {
    const { stops } = build([
      row('1', A, 0, member(BEA, 'Bea')),
      row('2', A, 3, member(ME, 'Ana')),
      row('3', B, 5, member(BEA, 'Bea')),
      row('4', C, 9, member(BEA, 'Bea')),
      row('5', C, 12, { ...member(ME, 'Ana'), ...waiting('action-5') }),
    ]);
    expect(stops.map(({ iAmHere }) => iAmHere)).toEqual([true, false, true]);
    expect(stops[0]!.people.map(({ isMe }) => isMe)).toEqual([false, true]);
  });
});

describe('buildStops: what has not been sent', () => {
  const mine = member(ME, 'Ana');

  it('a stop waits only when the check-in that made it waits', () => {
    const { stops } = build([
      row('1', A, 0, { ...mine, ...waiting('action-1') }),
      row('2', B, 5, member(BEA, 'Bea')),
      row('3', B, 9, { ...mine, ...waiting('action-3') }),
    ]);
    expect(stops.map(({ sendState }) => sendState)).toEqual(['waiting', 'sent']);
  });

  it('lists my unsent check-ins of the stop, and whether one is on its way', () => {
    const { stops } = build([
      row('1', A, 0, member(BEA, 'Bea')),
      row('2', A, 3, { ...mine, ...waiting('action-2', at(4)) }),
      row('3', A, 6, { ...mine, ...waiting('action-3') }),
      row('4', B, 9, mine),
    ]);
    expect(stops[0]!.myUnsent).toEqual([
      { checkInId: '2', actionId: 'action-2', onItsWay: true },
      { checkInId: '3', actionId: 'action-3', onItsWay: false },
    ]);
    expect(stops[1]!.myUnsent).toEqual([]);
    expect(stops[1]!.sendState).toBe('sent');
  });
});

describe('buildStops: a check-in the server refused', () => {
  const mine = member(ME, 'Ana');

  it('is in no stop, and makes none', () => {
    const {
      stops,
      current,
      refused: list,
    } = build([row('1', B, 5, { ...mine, ...refused('action-1', 'You are not in this crawl') })]);
    expect(stops).toEqual([]);
    expect(current).toBeNull();
    expect(list).toEqual([
      {
        checkInId: '1',
        actionId: 'action-1',
        placeName: 'Daktari',
        happenedAt: at(5),
        reason: 'You are not in this crawl',
      },
    ]);
  });

  it('does not split the stop it fell into, and I am not there by it', () => {
    const { stops } = build([
      row('1', A, 0, member(BEA, 'Bea')),
      row('2', B, 5, { ...mine, ...refused('action-2', 'No') }),
      row('3', A, 9, member(BEA, 'Bea')),
    ]);
    expect(stops).toHaveLength(1);
    expect(stops[0]).toMatchObject({
      id: '1',
      placeId: A.id,
      leftAt: null,
      isCurrent: true,
      iAmHere: false,
      myUnsent: [],
      sendState: 'sent',
    });
    expect(stops[0]!.people.map(({ name }) => name)).toEqual(['Bea']);
  });

  it('are listed newest first, with a reason also when the server gave none', () => {
    const { refused: list } = build([
      row('1', A, 0, { ...mine, ...refused('action-1', 'The crawl has ended') }),
      row('3', C, 20, { ...mine, ...refused('action-3', null) }),
      row('2', B, 10, { ...mine, ...refused('action-2', 'No') }),
    ]);
    expect(list.map(({ checkInId, placeName }) => [checkInId, placeName])).toEqual([
      ['3', 'Union'],
      ['2', 'Daktari'],
      ['1', 'Pri Mari'],
    ]);
    expect(list[0]!.reason).not.toBe('');
    expect(list[0]!.reason).toEqual(expect.any(String));
  });
});

describe('placesToCheckIn', () => {
  const mine = member(ME, 'Ana');
  const places = (rows: CheckInRow[], crawl: StopsCrawl = ON, held: PlaceRow[] = PLACES) =>
    placesToCheckIn(build(rows, crawl, held));

  it('no stop, no place', () => {
    expect(places([])).toEqual([]);
  });

  it('the most recently visited first, each once', () => {
    expect(
      places([row('1', A, 0), row('2', B, 5), row('3', C, 9), row('4', B, 12), row('5', A, 15)]),
    ).toEqual([
      { placeId: A.id, name: 'Pri Mari', isCurrent: true, iAmHere: false },
      { placeId: B.id, name: 'Daktari', isCurrent: false, iAmHere: false },
      { placeId: C.id, name: 'Union', isCurrent: false, iAmHere: false },
    ]);
  });

  it('I am here only at the place the crew is at now', () => {
    expect(places([row('1', A, 0, mine), row('2', B, 5, member(BEA, 'Bea'))])).toMatchObject([
      { placeId: B.id, isCurrent: true, iAmHere: false },
      { placeId: A.id, isCurrent: false, iAmHere: false },
    ]);
    expect(
      places([row('1', A, 0, mine), row('2', B, 5), row('3', B, 7, mine)]).map(
        ({ isCurrent, iAmHere }) => [isCurrent, iAmHere],
      ),
    ).toEqual([
      [true, true],
      [false, false],
    ]);
    // An earlier visit with me does not count for the place the crew is back at.
    expect(places([row('1', A, 0, mine), row('2', B, 5), row('3', A, 7)])[0]).toEqual({
      placeId: A.id,
      name: 'Pri Mari',
      isCurrent: true,
      iAmHere: false,
    });
  });

  it('no place is current, and I am at none, once the crawl is over for me', () => {
    const rows = [row('1', A, 0, mine), row('2', B, 5, mine)];
    for (const crawl of [
      { endedAt: at(30), leftAt: null },
      { endedAt: null, leftAt: at(30) },
    ]) {
      expect(places(rows, crawl)).toEqual([
        { placeId: B.id, name: 'Daktari', isCurrent: false, iAmHere: false },
        { placeId: A.id, name: 'Pri Mari', isCurrent: false, iAmHere: false },
      ]);
    }
  });

  it("the current stop's place is the one its newest check-in has, and an earlier stop's is the stop's", () => {
    const sameAsA: PlaceRow = { id: 'place-a2', name: 'Pri Mari 2', same_as: A.id };
    const sameAsB: PlaceRow = { id: 'place-b2', name: 'Daktari 2', same_as: B.id };
    const held = [...PLACES, sameAsA, sameAsB];
    expect(places([row('1', sameAsB, 0), row('2', A, 5), row('3', sameAsA, 9)], ON, held)).toEqual([
      { placeId: sameAsA.id, name: 'Pri Mari', isCurrent: true, iAmHere: false },
      { placeId: B.id, name: 'Daktari', isCurrent: false, iAmHere: false },
    ]);
  });
});

describe('buildStops: what this person may change', () => {
  const MEMBER: StopsCrawl = { ...ON, iAm: 'member' };
  const ADMIN: StopsCrawl = { ...ON, iAm: 'admin' };
  const mine = member(ME, 'Ana');
  const beas = member(BEA, 'Bea');
  const undoOf = (rows: CheckInRow[], crawl: StopsCrawl) =>
    build(rows, crawl).stops.map((stop) => stop.people.map((one) => one.undo));
  const venueOf = (rows: CheckInRow[], crawl: StopsCrawl) =>
    build(rows, crawl).stops.map((stop) => stop.changeVenueWith);

  it('a plain member: the venue of a stop they made, and an undo of their own check-ins only', () => {
    const rows = [
      row('1', A, 0, mine),
      row('2', A, 5, beas),
      row('3', B, 10, beas),
      row('4', B, 15, mine),
    ];
    expect(venueOf(rows, MEMBER)).toEqual(['1', null]);
    expect(undoOf(rows, MEMBER)).toEqual([
      ['1', null],
      [null, '4'],
    ]);
  });

  it("an admin: every venue and every check-in, nobody's too", () => {
    const rows = [row('1', A, 0, beas), row('2', A, 5), row('3', B, 10, mine)];
    expect(venueOf(rows, ADMIN)).toEqual(['1', '3']);
    expect(undoOf(rows, ADMIN)).toEqual([['1', '2'], ['3']]);
  });

  it('a plain member may not undo the check-in of nobody', () => {
    expect(undoOf([row('1', A, 0)], MEMBER)).toEqual([[null]]);
    expect(venueOf([row('1', A, 0)], MEMBER)).toEqual([null]);
  });

  it('nothing with no member row, in a crawl that ended, or one the person left', () => {
    const rows = [row('1', A, 0, mine)];
    for (const crawl of [
      ON,
      { ...ON, iAm: null },
      { endedAt: at(30), leftAt: null, iAm: 'admin' as const },
      { endedAt: null, leftAt: at(30), iAm: 'admin' as const },
    ]) {
      expect(venueOf(rows, crawl)).toEqual([null]);
      expect(undoOf(rows, crawl)).toEqual([[null]]);
    }
  });

  it('a check-in that waits is not undone (it is discarded), and names no venue change', () => {
    const rows = [row('1', A, 0, { ...mine, ...waiting('action-1') })];
    expect(venueOf(rows, ADMIN)).toEqual([null]);
    expect(undoOf(rows, ADMIN)).toEqual([[null]]);
  });

  it('the venue goes by the first check-in the server has: my waiting one before it does not count', () => {
    const rows = [row('1', A, 0, { ...mine, ...waiting('action-1') }), row('2', A, 5, beas)];
    expect(venueOf(rows, MEMBER)).toEqual([null]);
    expect(venueOf(rows, ADMIN)).toEqual(['2']);
    const theirsFirst = [row('1', A, 0, beas), row('2', A, 5, { ...mine, ...waiting('action-1') })];
    expect(venueOf(theirsFirst, MEMBER)).toEqual([null]);
  });

  it('a person with two check-ins in a stop: the count, and the undo takes the newest sent one', () => {
    const rows = [
      row('1', A, 0, mine),
      row('2', A, 5, mine),
      row('3', A, 9, { ...mine, ...waiting('action-3') }),
    ];
    const [stop] = build(rows, MEMBER).stops;
    expect(stop!.people).toMatchObject([{ checkInId: '1', at: at(0), count: 3, undo: '2' }]);
  });
});

describe('stopWith', () => {
  it('finds the stop by any of its check-ins, in any spelling, and none for an unknown one', () => {
    const stops = build([row('a1', A, 0), row('a2', A, 5), row('b1', B, 10)]);
    expect(stops.stops.map((stop) => stop.checkInIds)).toEqual([['a1', 'a2'], ['b1']]);
    expect(stopWith(stops, 'a2')?.id).toBe('a1');
    expect(stopWith(stops, 'B1')?.id).toBe('b1');
    expect(stopWith(stops, 'x')).toBeUndefined();
  });

  it('a refused check-in is in no stop', () => {
    const stops = build([row('1', A, 0, { ...member(ME, 'Ana'), ...refused('action-1', null) })]);
    expect(stopWith(stops, '1')).toBeUndefined();
  });
});
