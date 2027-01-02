import type { CrawlStop } from '@/data/stops';
import { formatDay, formatTime } from '@/lib/dates';

import { crewLine } from './crew-line';

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 18, 21, minutes)).toISOString();

const stop = (arrivedAt: string): CrawlStop => ({
  id: 'check-in-1',
  placeId: 'place-1',
  placeName: 'Zlata riba',
  arrivedAt,
  leftAt: null,
  isCurrent: true,
  people: [],
  sendState: 'sent',
  iAmHere: false,
  checkInPlaceId: 'place-1',
  myUnsent: [],
  checkInIds: ['check-in-1'],
  changeVenueWith: null,
});

const online = { now: at(40), offline: false, lastSyncAt: at(39) };
const offline = { ...online, offline: true };

it('says nothing before the first stop', () => {
  expect(crewLine(null, online)).toBeNull();
  expect(crewLine(null, offline)).toBeNull();
});

it('names the place, and how long the crew has been there', () => {
  expect(crewLine(stop(at(5)), online)).toEqual({
    line: 'Crew is at Zlata riba',
    detail: '35 min',
  });
});

it('with no connection says how old the copy is: the last sync that ended well', () => {
  expect(crewLine(stop(at(5)), offline)).toEqual({
    line: 'Crew is at Zlata riba',
    detail: `as of ${formatTime(at(39))}`,
  });
});

it("with no connection a stop that began after the last sync is as old as itself: the person's own check-in", () => {
  expect(crewLine(stop(at(39)), { ...offline, lastSyncAt: at(20) })?.detail).toBe(
    `as of ${formatTime(at(39))}`,
  );
});

it('with no connection on a device that never synced, the stop is as old as itself', () => {
  expect(crewLine(stop(at(12)), { ...offline, lastSyncAt: null })?.detail).toBe(
    `as of ${formatTime(at(12))}`,
  );
});

it('names the day too when the copy is of another day', () => {
  const twoDaysOn = new Date(Date.parse(at(40)) + 2 * 24 * 3600_000).toISOString();
  expect(crewLine(stop(at(5)), { ...offline, now: twoDaysOn })?.detail).toBe(
    `as of ${formatDay(at(39))}, ${formatTime(at(39))}`,
  );
});
