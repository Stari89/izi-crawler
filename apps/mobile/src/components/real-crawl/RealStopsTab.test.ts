import type { CrawlStop, StopPerson } from '@/data/stops';

import { peopleLine, timesLine } from './RealStopsTab';

const person = (name: string, isMe = false): StopPerson => ({
  checkInId: `check-in-${name}`,
  personId: `person-${name}`,
  name,
  hasName: true,
  isMe,
  at: at(21, 5),
  count: 1,
  undo: null,
});

// A time of day on this device's clock, so that the line reads the same in every time zone.
const at = (hours: number, minutes: number) => new Date(2026, 11, 31, hours, minutes).toISOString();

const stop = (over: Partial<CrawlStop>): CrawlStop => ({
  id: 'check-in-1',
  placeId: 'place-1',
  placeName: 'Gostilna Lipa',
  arrivedAt: at(21, 5),
  leftAt: null,
  isCurrent: false,
  people: [],
  sendState: 'sent',
  iAmHere: false,
  checkInPlaceId: 'place-1',
  myUnsent: [],
  checkInIds: ['check-in-1'],
  changeVenueWith: null,
  ...over,
});

describe('peopleLine', () => {
  it('nobody is no line', () => {
    expect(peopleLine([])).toBe('');
  });

  it('one person is their name', () => {
    expect(peopleLine([person('Bor')])).toBe('Bor');
  });

  it('two people are both named, whoever made the stop first', () => {
    expect(peopleLine([person('Bor'), person('Cita')])).toBe('Bor and Cita');
    expect(peopleLine([person('Cita'), person('Bor')])).toBe('Cita and Bor');
  });

  it('three people are the first and "2 more"', () => {
    expect(peopleLine([person('Bor'), person('Cita'), person('Dan')])).toBe('Bor and 2 more');
  });

  it('more people are the first and everyone else, counted', () => {
    expect(peopleLine([person('Bor'), person('Cita'), person('Dan'), person('Eva')])).toBe(
      'Bor and 3 more',
    );
    expect(
      peopleLine(['Bor', 'Cita', 'Dan', 'Eva', 'Fin', 'Gal', 'Hana'].map((n) => person(n))),
    ).toBe('Bor and 6 more');
  });

  it('this person is "You", wherever they stand', () => {
    expect(peopleLine([person('Ana', true)])).toBe('You');
    expect(peopleLine([person('Bor'), person('Ana', true)])).toBe('Bor and You');
    expect(peopleLine([person('Ana', true), person('Bor'), person('Cita')])).toBe('You and 2 more');
    // Counted among the rest, not named.
    expect(peopleLine([person('Bor'), person('Cita'), person('Ana', true)])).toBe('Bor and 2 more');
  });
});

describe('timesLine', () => {
  it('the stop the crew is at: when it arrived, and how long it has been so far', () => {
    expect(timesLine(stop({ isCurrent: true }), at(21, 17))).toBe('Arrived 21:05 · So far 12 min');
    // The time it was left at, if a stop that is current had one, is not what counts.
    expect(timesLine(stop({ isCurrent: true, leftAt: at(21, 6) }), at(22, 10))).toBe(
      'Arrived 21:05 · So far 1 h 5 min',
    );
  });

  it('a stop the crew has left: when it arrived, and how long it stayed', () => {
    expect(timesLine(stop({ leftAt: at(21, 40) }), at(23, 0))).toBe(
      'Arrived 21:05 · Stayed 35 min',
    );
  });

  it('a last stop that is not current and was never left: the arrival alone', () => {
    expect(timesLine(stop({ isCurrent: false, leftAt: null }), at(23, 0))).toBe('Arrived 21:05');
  });
});
