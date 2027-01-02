import { type Action, checkInActionSchema, compareCheckIns } from '@izi-crawler/shared';
import { waitFor } from '@testing-library/react-native';

import { checkIn, checkInKind, isValidPlaceName, NotInCrawlError, venuePlace } from './check-ins';
import { resetClock, setClock } from './clock';
import { startCrawl } from './crawls';
import type { Database } from './db/types';
import type { Identity } from './identity/identity';
import { newId, resetIdSource } from './ids';
import { setName } from './me';
import { ACTION_KINDS } from './outbox/action-kinds';
import { CannotDiscardError, discard } from './outbox/outbox';
import { imHereToo, placesToCheckIn, useStops } from './stops';
import {
  createDeviceDatabase,
  pinClockAndIds,
  PINNED_TIME,
  refuseEntry,
  renderDataHook,
} from './testing/device-database';

jest.mock('expo-crypto', () => jest.requireActual('./testing/expo-crypto-node'));

let db: Database;
let identity: Identity;

beforeEach(async () => {
  pinClockAndIds();
  ({ db, identity } = await createDeviceDatabase());
});

afterEach(async () => {
  resetClock();
  resetIdSource();
  await db.close();
});

type PlaceRow = {
  id: string;
  crawl_id: string;
  name: string;
  lat: number | null;
  lng: number | null;
  accuracy_m: number | null;
  pending_action_id: string | null;
};
type CheckInRow = {
  id: string;
  crawl_id: string;
  place_id: string;
  person_id: string | null;
  name: string | null;
  happened_at: string;
  pending_action_id: string | null;
};
type OutboxRow = {
  id: string;
  type: string;
  action: string;
  depends_on: string;
  status: string;
  first_sent_at: string | null;
  crawl_id: string | null;
};

const MINUTE = 60_000;
const later = (ms: number) => new Date(Date.parse(PINNED_TIME) + ms).toISOString();
const clockAt = (ms: number) => setClock(() => new Date(Date.parse(PINNED_TIME) + ms));

const readPlaces = () => db.all<PlaceRow>('SELECT * FROM crawl_places ORDER BY rowid');
const readCheckIns = () => db.all<CheckInRow>('SELECT * FROM check_ins ORDER BY rowid');
const readOutbox = () => db.all<OutboxRow>('SELECT * FROM outbox ORDER BY seq');
const readAll = async () => ({
  crawls: await db.all('SELECT * FROM crawls ORDER BY rowid'),
  members: await db.all('SELECT * FROM crawl_members ORDER BY rowid'),
  places: await readPlaces(),
  checkIns: await readCheckIns(),
  outbox: await readOutbox(),
});

// The outbox row of the check-in, and its action as the shared schema reads it.
async function entryOf(checkInId: string) {
  const row = (await readOutbox()).find(({ action }) => {
    const sent = JSON.parse(action) as Action;
    return sent.type === 'check-in' && sent.checkInId === checkInId;
  });
  if (!row) throw new Error(`no entry of the check-in ${checkInId}`);
  return { row, action: checkInActionSchema.parse(JSON.parse(row.action)) };
}

const startEntryId = async () =>
  (await readOutbox()).find(({ type }) => type === 'start-crawl')!.id;

// A crawl the server has: its start was accepted and its records came back.
async function sentCrawl(): Promise<string> {
  const crawlId = await startCrawl(db);
  await db.run("DELETE FROM outbox WHERE type = 'start-crawl'");
  await db.run('UPDATE crawls SET pending_action_id = NULL');
  await db.run('UPDATE crawl_members SET pending_action_id = NULL');
  return crawlId;
}

// A place as the crawl's feed brought it.
async function serverPlace(
  crawlId: string,
  name: string,
  over: { sameAs?: string; lat?: number; lng?: number } = {},
): Promise<string> {
  const id = newId();
  await db.run(
    `INSERT INTO crawl_places (id, crawl_id, name, lat, lng, source, same_as)
     VALUES (?, ?, ?, ?, ?, 'user', ?)`,
    [id, crawlId, name, over.lat ?? null, over.lng ?? null, over.sameAs ?? null],
  );
  return id;
}

// Another member's check-in, as the crawl's feed brought it.
async function serverCheckIn(crawlId: string, placeId: string, happenedAt: string) {
  const id = newId();
  await db.run(
    `INSERT INTO check_ins (id, crawl_id, place_id, person_id, name, happened_at)
     VALUES (?, ?, ?, 'bea', 'Bea', ?)`,
    [id, crawlId, placeId, happenedAt],
  );
  return id;
}

const typed = (name: string) => ({ name, position: null });
const HERE = { lat: 46.0511, lng: 14.5051, accuracyM: 12 };

describe('checkIn, at a place typed by the person', () => {
  it('writes the place, the check-in and one outbox entry, all waiting', async () => {
    await setName(db, 'Ana');
    const crawlId = await sentCrawl();
    const changed = jest.fn();
    db.onChange(changed);

    const checkInId = await checkIn(db, { crawlId, place: { name: 'Pri Mari', position: HERE } });

    const { row, action } = await entryOf(checkInId);
    expect(await readPlaces()).toEqual([
      {
        id: action.place.id,
        crawl_id: crawlId,
        name: 'Pri Mari',
        lat: HERE.lat,
        lng: HERE.lng,
        accuracy_m: 12,
        source: 'user',
        source_id: null,
        same_as: null,
        same_as_check_in_id: null,
        pending_action_id: action.id,
      },
    ]);
    expect(await readCheckIns()).toEqual([
      {
        id: checkInId,
        crawl_id: crawlId,
        place_id: action.place.id,
        person_id: identity.personId,
        name: 'Ana',
        happened_at: PINNED_TIME,
        pending_action_id: action.id,
      },
    ]);
    expect(row).toMatchObject({
      id: action.id,
      type: 'check-in',
      status: 'waiting',
      depends_on: '[]',
      first_sent_at: null,
      crawl_id: crawlId,
    });
    expect(JSON.parse(row.action)).toEqual({
      id: action.id,
      type: 'check-in',
      happenedAt: PINNED_TIME,
      crawlId,
      checkInId,
      place: { id: action.place.id, name: 'Pri Mari', ...HERE },
      after: null,
    });
    // One check-in entry, next to the name's.
    expect((await readOutbox()).map(({ type }) => type)).toEqual(['set-name', 'check-in']);
    // The three IDs are three.
    expect(new Set([action.id, checkInId, action.place.id]).size).toBe(3);
    // One transaction: whoever reads is told once, of all three tables.
    expect(changed).toHaveBeenCalledTimes(1);
    expect([...(changed.mock.calls[0]![0] as Set<string>)].sort()).toEqual([
      'check_ins',
      'crawl_places',
      'outbox',
    ]);
  });

  it('a place with no position sends nulls, and one with no accuracy sends the position alone', async () => {
    const crawlId = await sentCrawl();
    const first = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    expect((await entryOf(first)).action.place).toMatchObject({
      lat: null,
      lng: null,
      accuracyM: null,
    });
    const second = await checkIn(db, {
      crawlId,
      place: { name: 'Daktari', position: { ...HERE, accuracyM: null } },
    });
    expect((await entryOf(second)).action.place).toMatchObject({
      lat: HERE.lat,
      lng: HERE.lng,
      accuracyM: null,
    });
    expect((await readPlaces()).map(({ lat, lng, accuracy_m }) => [lat, lng, accuracy_m])).toEqual([
      [null, null, null],
      [HERE.lat, HERE.lng, null],
    ]);
  });

  it('the name loses the spaces round it, and a person with no name yet checks in under none', async () => {
    const crawlId = await sentCrawl();
    const checkInId = await checkIn(db, { crawlId, place: typed('  Pri Mari ') });
    expect((await entryOf(checkInId)).action.place.name).toBe('Pri Mari');
    expect(await readPlaces()).toMatchObject([{ name: 'Pri Mari' }]);
    expect(await readCheckIns()).toMatchObject([{ person_id: identity.personId, name: null }]);
  });

  it('a name that waits to be sent is the name of the check-in', async () => {
    await setName(db, 'Ana');
    const crawlId = await sentCrawl();
    await setName(db, 'Anja');
    await checkIn(db, { crawlId, place: typed('Pri Mari') });
    expect(await readCheckIns()).toMatchObject([{ name: 'Anja' }]);
  });
});

describe('checkIn: after', () => {
  const timeOf = async (checkInId: string) =>
    (await readCheckIns()).find((row) => row.id === checkInId)!.happened_at;

  it('is the newest check-in the device holds, its own unsent ones too', async () => {
    const crawlId = await sentCrawl();
    clockAt(2 * MINUTE);
    const first = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    expect((await entryOf(first)).action.after).toBeNull();
    clockAt(3 * MINUTE);
    const second = await checkIn(db, { crawlId, place: typed('Daktari') });
    expect((await entryOf(second)).action.after).toBe(first);
    clockAt(4 * MINUTE);
    const third = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    expect((await entryOf(third)).action.after).toBe(second);
  });

  it('a clock that was put back: the check-in still comes after the newest one held', async () => {
    const crawlId = await sentCrawl();
    clockAt(2 * MINUTE);
    const first = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    clockAt(1 * MINUTE);
    const second = await checkIn(db, { crawlId, place: typed('Daktari') });
    const entry = await entryOf(second);
    expect(entry.action.after).toBe(first);
    // Its row is a millisecond after the first. What is sent has the device's own clock: the
    // server corrects that by the difference between the two clocks.
    expect(await timeOf(second)).toBe(later(2 * MINUTE + 1));
    expect(entry.action.happenedAt).toBe(later(1 * MINUTE));
    // The clock is right again: its own time.
    clockAt(3 * MINUTE);
    const third = await checkIn(db, { crawlId, place: typed('Union') });
    expect((await entryOf(third)).action.after).toBe(second);
    expect(await timeOf(third)).toBe(later(3 * MINUTE));
  });

  it('a clock that stands still: each check-in comes after the one before, whatever the IDs', async () => {
    const crawlId = await sentCrawl();
    const first = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    const second = await checkIn(db, { crawlId, place: typed('Daktari') });
    const third = await checkIn(db, { crawlId, place: typed('Union') });
    // Each ID sorts before the one made earlier, and the order is still the order of the presses.
    expect(second < first).toBe(true);
    expect((await entryOf(second)).action.after).toBe(first);
    expect((await entryOf(third)).action.after).toBe(second);
    const held = (await readCheckIns()).map((row) => ({
      id: row.id,
      placeId: row.place_id,
      personId: row.person_id,
      happenedAt: row.happened_at,
    }));
    expect(held.sort(compareCheckIns).map((one) => one.id)).toEqual([first, second, third]);
  });

  it("comes after the other members' check-ins, in another spelling of the time too", async () => {
    const crawlId = await sentCrawl();
    const placeId = await serverPlace(crawlId, 'Pri Mari');
    // 18:10 in UTC, written with an offset: as text it sorts after every time of the device.
    const theirs = await serverCheckIn(crawlId, placeId, '2026-12-31T19:10:00+01:00');
    // The device's clock is five minutes behind the server's.
    clockAt(5 * MINUTE);
    const mine = await checkIn(db, { crawlId, place: { placeId } });
    expect((await entryOf(mine)).action.after).toBe(theirs);
    expect(await timeOf(mine)).toBe(later(10 * MINUTE + 1));
    clockAt(20 * MINUTE);
    const next = await checkIn(db, { crawlId, place: { placeId } });
    expect((await entryOf(next)).action.after).toBe(mine);
    expect(await timeOf(next)).toBe(later(20 * MINUTE));
  });

  it('a time spelled with an offset is compared as a time, not as text', async () => {
    const crawlId = await sentCrawl();
    const placeId = await serverPlace(crawlId, 'Pri Mari');
    // 18:10 in UTC; as text it sorts after 18:20 of the device.
    await serverCheckIn(crawlId, placeId, '2026-12-31T19:10:00+01:00');
    clockAt(20 * MINUTE);
    const mine = await checkIn(db, { crawlId, place: { placeId } });
    expect(await timeOf(mine)).toBe(later(20 * MINUTE));
  });

  it('does not count a check-in the server refused, nor one of another crawl', async () => {
    const crawlId = await sentCrawl();
    const first = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    clockAt(10 * MINUTE);
    const refused = await checkIn(db, { crawlId, place: typed('Daktari') });
    await refuseEntry(db, (await entryOf(refused)).action.id, 'crawl_full', 'Too many');
    // An ended crawl's, newer than anything here.
    const other = newId();
    await db.run('INSERT INTO crawls (id, started_at, ended_at) VALUES (?, ?, ?)', [
      other,
      PINNED_TIME,
      later(60 * MINUTE),
    ]);
    await serverCheckIn(other, await serverPlace(other, 'Union'), later(30 * MINUTE));

    clockAt(20 * MINUTE);
    const next = await checkIn(db, { crawlId, place: typed('Union') });
    expect((await entryOf(next)).action.after).toBe(first);
  });

  it('a refused check-in that is all the device holds leaves after null', async () => {
    const crawlId = await sentCrawl();
    const refused = await checkIn(db, { crawlId, place: typed('Daktari') });
    await refuseEntry(db, (await entryOf(refused)).action.id, 'crawl_full', 'Too many');
    const next = await checkIn(db, { crawlId, place: typed('Union') });
    expect((await entryOf(next)).action.after).toBeNull();
  });
});

describe('checkIn: what it depends on', () => {
  it("the crawl's start, while that still waits", async () => {
    const crawlId = await startCrawl(db);
    const start = await startEntryId();
    const checkInId = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    const { row, action } = await entryOf(checkInId);
    expect(action.dependsOn).toEqual([start]);
    expect(JSON.parse(row.depends_on)).toEqual([start]);
    // Also once a try to send the start has gone out.
    await db.run('UPDATE outbox SET first_sent_at = ? WHERE id = ?', [PINNED_TIME, start]);
    const second = await checkIn(db, { crawlId, place: typed('Daktari') });
    expect((await entryOf(second)).action.dependsOn).toEqual([start]);
  });

  it('nothing, once the server has the crawl', async () => {
    const crawlId = await sentCrawl();
    const checkInId = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    const { row } = await entryOf(checkInId);
    expect(JSON.parse(row.action)).not.toHaveProperty('dependsOn');
    expect(row.depends_on).toBe('[]');
  });

  it('never an earlier check-in, the place it made or a name that waits: only the start', async () => {
    await setName(db, 'Ana');
    const crawlId = await startCrawl(db);
    const start = await startEntryId();
    const first = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    const placeId = (await entryOf(first)).action.place.id;
    await setName(db, 'Anja');
    // At the place the first one made, which the server has not heard of, and after it.
    const second = await checkIn(db, { crawlId, place: { placeId } });
    const third = await checkIn(db, { crawlId, place: typed('pri mari') });
    for (const checkInId of [first, second, third]) {
      const { row, action } = await entryOf(checkInId);
      expect(action.dependsOn).toEqual([start]);
      expect(JSON.parse(row.depends_on)).toEqual([start]);
    }
    expect((await entryOf(second)).action.after).toBe(first);

    // The same once the crawl is the server's: nothing at all.
    await db.run('DELETE FROM outbox WHERE id = ?', [start]);
    await db.run('UPDATE crawls SET pending_action_id = NULL');
    const fourth = await checkIn(db, { crawlId, place: { placeId } });
    const { row, action } = await entryOf(fourth);
    expect(action.after).not.toBeNull();
    expect(action.dependsOn).toBeUndefined();
    expect(row.depends_on).toBe('[]');
    // Each stands by itself: it carries the whole place.
    expect(action.place).toEqual((await entryOf(first)).action.place);
  });
});

describe('checkIn: the place', () => {
  it('a typed name the crawl has a place for is that place, whatever its capitals and spaces', async () => {
    const crawlId = await sentCrawl();
    const placeId = await serverPlace(crawlId, 'Pri Mari', { lat: 46.05, lng: 14.5 });
    const before = await readPlaces();

    const checkInId = await checkIn(db, {
      crawlId,
      place: { name: '  pri MARI ', position: HERE },
    });

    expect(await readPlaces()).toEqual(before);
    expect(await readCheckIns()).toMatchObject([{ id: checkInId, place_id: placeId }]);
    // The place as the crawl has it, not as it was typed or read now.
    expect((await entryOf(checkInId)).action.place).toEqual({
      id: placeId,
      name: 'Pri Mari',
      lat: 46.05,
      lng: 14.5,
      accuracyM: null,
    });
  });

  it.each([
    ['istiklal', 'İSTİKLAL'],
    ['Kırmızı', 'KIRMIZI'],
    ['Straße', 'STRASSE'],
    ['Cafe\u0301 Central', 'Caf\u00e9 Central'],
  ])('%s and %s are one name', async (held, again) => {
    const crawlId = await sentCrawl();
    await checkIn(db, { crawlId, place: typed(held) });
    await checkIn(db, { crawlId, place: typed(again) });
    expect(await readPlaces()).toHaveLength(1);
  });

  it('an accent makes another name', async () => {
    const crawlId = await sentCrawl();
    await checkIn(db, { crawlId, place: typed('Žaba') });
    await checkIn(db, { crawlId, place: typed('Zaba') });
    expect(await readPlaces()).toHaveLength(2);
  });

  it('capitals outside a to z count as capitals too', async () => {
    const crawlId = await sentCrawl();
    const placeId = await serverPlace(crawlId, 'Pri Žabi', { lat: 46.05, lng: 14.5 });
    const before = await readPlaces();
    const checkInId = await checkIn(db, { crawlId, place: { name: 'pri žabi', position: HERE } });
    expect(await readPlaces()).toEqual(before);
    expect(await readCheckIns()).toMatchObject([{ id: checkInId, place_id: placeId }]);
  });

  it('a place of its own that has not been sent is used again, and sent whole again', async () => {
    const crawlId = await sentCrawl();
    const first = await checkIn(db, { crawlId, place: { name: 'Pri Mari', position: HERE } });
    const made = (await entryOf(first)).action;
    const second = await checkIn(db, { crawlId, place: typed('PRI MARI') });
    const again = (await entryOf(second)).action;

    expect(again.place).toEqual({ id: made.place.id, name: 'Pri Mari', ...HERE });
    // One place, still the first action's.
    expect(await readPlaces()).toMatchObject([{ id: made.place.id, pending_action_id: made.id }]);
    expect((await readCheckIns()).map(({ place_id }) => place_id)).toEqual([
      made.place.id,
      made.place.id,
    ]);
  });

  it('of two places with the name, the one the server has is used', async () => {
    const crawlId = await sentCrawl();
    const first = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    const own = (await entryOf(first)).action.place.id;
    // The server's place has the ID that sorts last.
    const theirs = 'ffffffff-0000-7000-8000-000000000000';
    await db.run(
      "INSERT INTO crawl_places (id, crawl_id, name, source) VALUES (?, ?, 'Pri Mari', 'user')",
      [theirs, crawlId],
    );
    expect(own < theirs).toBe(true);
    const second = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    expect((await entryOf(second)).action.place.id).toBe(theirs);
  });

  it('a place that is marked as the same as another is not used for its name: a new one is made', async () => {
    const crawlId = await sentCrawl();
    const kept = await serverPlace(crawlId, 'Mari');
    const merged = await serverPlace(crawlId, 'Pri Mari', { sameAs: kept });
    const checkInId = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    const { place } = (await entryOf(checkInId)).action;
    expect([kept, merged]).not.toContain(place.id);
    expect(await readPlaces()).toHaveLength(3);
    expect(await readCheckIns()).toMatchObject([{ place_id: place.id }]);
  });

  it("another crawl's place of that name is not used", async () => {
    const crawlId = await sentCrawl();
    const other = newId();
    await db.run('INSERT INTO crawls (id, started_at, ended_at) VALUES (?, ?, ?)', [
      other,
      PINNED_TIME,
      PINNED_TIME,
    ]);
    const theirs = await serverPlace(other, 'Pri Mari');
    const checkInId = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    const { place } = (await entryOf(checkInId)).action;
    expect(place.id).not.toBe(theirs);
    expect(await readPlaces()).toMatchObject([
      { id: theirs, crawl_id: other },
      { id: place.id, crawl_id: crawlId },
    ]);
  });

  it('by its ID: the place is sent whole, with the accuracy the device read for its own', async () => {
    const crawlId = await sentCrawl();
    const first = await checkIn(db, { crawlId, place: { name: 'Pri Mari', position: HERE } });
    const own = (await entryOf(first)).action.place;
    const theirs = await serverPlace(crawlId, 'Daktari', { lat: 46.05, lng: 14.5 });
    const before = await readPlaces();

    const second = await checkIn(db, { crawlId, place: { placeId: own.id } });
    const third = await checkIn(db, { crawlId, place: { placeId: theirs } });

    expect((await entryOf(second)).action.place).toEqual(own);
    expect((await entryOf(third)).action.place).toEqual({
      id: theirs,
      name: 'Daktari',
      lat: 46.05,
      lng: 14.5,
      accuracyM: null,
    });
    expect(await readPlaces()).toEqual(before);
  });

  it('a place ID of another crawl, or one the device does not hold, rejects and writes nothing', async () => {
    const crawlId = await sentCrawl();
    const other = newId();
    await db.run('INSERT INTO crawls (id, started_at, ended_at) VALUES (?, ?, ?)', [
      other,
      PINNED_TIME,
      PINNED_TIME,
    ]);
    const theirs = await serverPlace(other, 'Pri Mari');
    const before = await readAll();
    await expect(checkIn(db, { crawlId, place: { placeId: theirs } })).rejects.toThrow(
      'The crawl has no such place',
    );
    await expect(checkIn(db, { crawlId, place: { placeId: newId() } })).rejects.toThrow(
      'The crawl has no such place',
    );
    expect(await readAll()).toEqual(before);
  });

  it('a name that is none rejects and writes nothing; 60 characters are a name', async () => {
    const crawlId = await sentCrawl();
    const before = await readAll();
    for (const name of ['', '   ', 'x'.repeat(61)]) {
      expect(isValidPlaceName(name)).toBe(false);
      await expect(checkIn(db, { crawlId, place: typed(name) })).rejects.toMatchObject({
        name: 'ZodError',
      });
    }
    expect(await readAll()).toEqual(before);

    for (const name of ['x', 'x'.repeat(60), `  ${'x'.repeat(60)}  `]) {
      expect(isValidPlaceName(name)).toBe(true);
    }
    await checkIn(db, { crawlId, place: typed('x'.repeat(60)) });
    expect(await readCheckIns()).toHaveLength(1);
  });

  it('a position that is none rejects and writes nothing', async () => {
    const crawlId = await sentCrawl();
    const before = await readAll();
    await expect(
      checkIn(db, { crawlId, place: { name: 'Pri Mari', position: { ...HERE, lat: 91 } } }),
    ).rejects.toMatchObject({ name: 'ZodError' });
    expect(await readAll()).toEqual(before);
  });
});

describe('venuePlace: the place a change of venue is sent with', () => {
  const noPosition = { lat: null, lng: null, accuracyM: null };

  it('a place the server has, by its ID or by its name in any capitals: its ID and name, and never a position', async () => {
    const crawlId = await sentCrawl();
    const placeId = await serverPlace(crawlId, 'Pri Mari', { lat: 46.05, lng: 14.5 });
    await db.run('UPDATE crawl_places SET accuracy_m = 12 WHERE id = ?', [placeId]);
    const sent = { id: placeId, name: 'Pri Mari', ...noPosition };
    expect(await venuePlace(db, crawlId, { placeId })).toEqual(sent);
    expect(await venuePlace(db, crawlId, { name: '  pri MARI ' })).toEqual(sent);
  });

  it('a new name is a new place with no position, and nothing is written', async () => {
    const crawlId = await sentCrawl();
    await serverPlace(crawlId, 'Pri Mari', { lat: 46.05, lng: 14.5 });
    const before = await readAll();
    const sent = await venuePlace(db, crawlId, { name: '  Daktari ' });
    expect(sent).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      name: 'Daktari',
      ...noPosition,
    });
    expect(await readAll()).toEqual(before);
  });

  it("a place that is only on the device waits, by its ID and by its name: the person's own unsent check-in's", async () => {
    const crawlId = await sentCrawl();
    const checkInId = await checkIn(db, { crawlId, place: { name: 'Pri Mari', position: HERE } });
    const own = (await entryOf(checkInId)).action.place.id;
    expect(await venuePlace(db, crawlId, { placeId: own })).toBe('waits');
    expect(await venuePlace(db, crawlId, { name: 'pri mari' })).toBe('waits');
  });

  it("the place of a check-in the server refused waits too, until it is discarded: then the name is a new place's", async () => {
    const crawlId = await sentCrawl();
    const checkInId = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    const { action } = await entryOf(checkInId);
    await refuseEntry(db, action.id, 'crawl_full', 'This crawl has too many check-ins');
    expect(await venuePlace(db, crawlId, { placeId: action.place.id })).toBe('waits');
    expect(await venuePlace(db, crawlId, { name: 'Pri Mari' })).toBe('waits');

    await discard(db, action.id);
    expect(await venuePlace(db, crawlId, { placeId: action.place.id })).toBeNull();
    const sent = await venuePlace(db, crawlId, { name: 'Pri Mari' });
    expect(sent).toMatchObject({ name: 'Pri Mari', ...noPosition });
    expect(sent).not.toMatchObject({ id: action.place.id });
  });

  it('once the check-in is accepted its place no longer waits', async () => {
    const crawlId = await sentCrawl();
    const checkInId = await checkIn(db, { crawlId, place: { name: 'Pri Mari', position: HERE } });
    const { action } = await entryOf(checkInId);
    await db.transaction((tx) => checkInKind.accepted(tx, action));
    expect(await venuePlace(db, crawlId, { placeId: action.place.id })).toEqual({
      id: action.place.id,
      name: 'Pri Mari',
      ...noPosition,
    });
  });

  it('of two places with the name, the one the server has is sent, whatever the IDs', async () => {
    const crawlId = await sentCrawl();
    const first = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    const own = (await entryOf(first)).action.place.id;
    // The server's place has the ID that sorts last.
    const theirs = 'ffffffff-0000-7000-8000-000000000000';
    await db.run(
      "INSERT INTO crawl_places (id, crawl_id, name, source) VALUES (?, ?, 'Pri Mari', 'user')",
      [theirs, crawlId],
    );
    expect(own < theirs).toBe(true);
    expect(await venuePlace(db, crawlId, { name: 'pri mari' })).toEqual({
      id: theirs,
      name: 'Pri Mari',
      ...noPosition,
    });
    // By its ID the device's own still waits.
    expect(await venuePlace(db, crawlId, { placeId: own })).toBe('waits');
  });

  it('a place marked as the same as another is not used for its name, and is found by its ID', async () => {
    const crawlId = await sentCrawl();
    const kept = await serverPlace(crawlId, 'Mari');
    const merged = await serverPlace(crawlId, 'Pri Mari', { sameAs: kept });
    const sent = await venuePlace(db, crawlId, { name: 'Pri Mari' });
    expect(sent).toMatchObject({ name: 'Pri Mari', ...noPosition });
    expect([kept, merged]).not.toContain((sent as { id: string }).id);
    expect(await venuePlace(db, crawlId, { placeId: merged })).toEqual({
      id: merged,
      name: 'Pri Mari',
      ...noPosition,
    });
  });

  it("a place the device does not hold, or holds for another crawl, is null; another crawl's name is a new place", async () => {
    const crawlId = await sentCrawl();
    const other = newId();
    await db.run('INSERT INTO crawls (id, started_at, ended_at) VALUES (?, ?, ?)', [
      other,
      PINNED_TIME,
      PINNED_TIME,
    ]);
    const theirs = await serverPlace(other, 'Pri Mari');
    expect(await venuePlace(db, crawlId, { placeId: newId() })).toBeNull();
    expect(await venuePlace(db, crawlId, { placeId: theirs })).toBeNull();
    const sent = await venuePlace(db, crawlId, { name: 'Pri Mari' });
    expect(sent).toMatchObject({ name: 'Pri Mari' });
    expect(sent).not.toMatchObject({ id: theirs });
  });

  it('a name that is none rejects', async () => {
    const crawlId = await sentCrawl();
    await expect(venuePlace(db, crawlId, { name: '   ' })).rejects.toThrow();
    await expect(venuePlace(db, crawlId, { name: 'x'.repeat(61) })).rejects.toThrow();
  });
});

describe('checkIn: a crawl the person is not in', () => {
  async function expectNotIn(crawlId: string) {
    const before = await readAll();
    for (const place of [typed('Pri Mari'), { placeId: newId() }]) {
      await expect(checkIn(db, { crawlId, place })).rejects.toThrow(NotInCrawlError);
    }
    expect(await readAll()).toEqual(before);
  }

  it('an ended crawl', async () => {
    const crawlId = await sentCrawl();
    await db.run('UPDATE crawls SET ended_at = ?', [PINNED_TIME]);
    await expectNotIn(crawlId);
  });

  it('a crawl the person left', async () => {
    const crawlId = await sentCrawl();
    await db.run('UPDATE crawls SET left_at = ?', [PINNED_TIME]);
    await expectNotIn(crawlId);
  });

  it('a crawl whose start was refused', async () => {
    const crawlId = await startCrawl(db);
    await refuseEntry(db, await startEntryId(), 'already_in_crawl', 'You are already in a crawl');
    await expectNotIn(crawlId);
  });

  it('a crawl the device does not hold', async () => {
    await sentCrawl();
    await expectNotIn(newId());
  });

  it('the error says so, by name', () => {
    const error = new NotInCrawlError();
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('NotInCrawlError');
    expect(error.message).toBe('You are not in this crawl');
  });
});

describe('checkInKind', () => {
  const sent = (actionId: string) =>
    db.run('UPDATE outbox SET first_sent_at = ? WHERE id = ?', [PINNED_TIME, actionId]);

  it('is the kind of the check-in action', () => {
    expect(ACTION_KINDS['check-in']).toBe(checkInKind);
    expect(checkInKind.type).toBe('check-in');
  });

  it('discard removes the check-in, its entry and the place it made', async () => {
    const crawlId = await sentCrawl();
    const before = await readAll();
    const checkInId = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    await discard(db, (await entryOf(checkInId)).action.id);
    expect(await readAll()).toEqual(before);
    expect(before.crawls).toHaveLength(1);
  });

  it('discard keeps a place another check-in of the device is at, until that one goes too', async () => {
    const crawlId = await sentCrawl();
    const first = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    const second = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    const { place, id: firstAction } = (await entryOf(first)).action;
    const secondAction = (await entryOf(second)).action.id;

    await discard(db, firstAction);
    expect(await readCheckIns()).toMatchObject([{ id: second, place_id: place.id }]);
    expect(await readPlaces()).toMatchObject([{ id: place.id }]);
    expect((await readOutbox()).map(({ id }) => id)).toEqual([secondAction]);

    await discard(db, secondAction);
    expect(await readCheckIns()).toEqual([]);
    expect(await readPlaces()).toEqual([]);
    expect(await readOutbox()).toEqual([]);
  });

  it('discard keeps a place the server has, and the check-ins of the others', async () => {
    const crawlId = await sentCrawl();
    const placeId = await serverPlace(crawlId, 'Pri Mari');
    const theirs = await serverCheckIn(crawlId, placeId, PINNED_TIME);
    const before = await readAll();
    const mine = await checkIn(db, { crawlId, place: { placeId } });
    const other = await checkIn(db, { crawlId, place: typed('Daktari') });
    await discard(db, (await entryOf(mine)).action.id);
    expect(await readPlaces()).toMatchObject([{ id: placeId }, { name: 'Daktari' }]);
    expect((await readCheckIns()).map(({ id }) => id)).toEqual([theirs, other]);
    await discard(db, (await entryOf(other)).action.id);
    expect(await readAll()).toEqual(before);

    // Also a place of the server's that nobody is at any more: every check-in there was undone.
    const empty = await serverPlace(crawlId, 'Union');
    const alone = await checkIn(db, { crawlId, place: typed('union') });
    expect(await readCheckIns()).toMatchObject([{ id: theirs }, { id: alone, place_id: empty }]);
    await discard(db, (await entryOf(alone)).action.id);
    expect(await readPlaces()).toMatchObject([{ id: placeId }, { id: empty }]);
  });

  it('discard leaves a row the server has sent back since: the check-in is in the crawl', async () => {
    const crawlId = await sentCrawl();
    const checkInId = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    const { action } = await entryOf(checkInId);
    // The record came back while the entry was still there.
    await db.run('UPDATE check_ins SET pending_action_id = NULL');
    await db.run('UPDATE crawl_places SET pending_action_id = NULL');
    await db.transaction((tx) => checkInKind.discard(tx, action));
    expect(await readCheckIns()).toMatchObject([{ id: checkInId }]);
    expect(await readPlaces()).toMatchObject([{ id: action.place.id }]);
  });

  it('a check-in that is on its way cannot be discarded', async () => {
    const crawlId = await sentCrawl();
    const checkInId = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    const actionId = (await entryOf(checkInId)).action.id;
    await sent(actionId);
    const before = await readAll();
    await expect(discard(db, actionId)).rejects.toThrow(CannotDiscardError);
    expect(await readAll()).toEqual(before);
    expect(before.checkIns).toHaveLength(1);
  });

  it('accepted: the check-in and its place no longer wait', async () => {
    const crawlId = await sentCrawl();
    const first = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    const second = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    const { action } = await entryOf(first);
    const secondAction = (await entryOf(second)).action.id;
    // As the push does: the entry goes, then the kind is told.
    await db.transaction(async (tx) => {
      await tx.run('DELETE FROM outbox WHERE id = ?', [action.id]);
      await checkInKind.accepted(tx, action);
    });
    expect(await readCheckIns()).toMatchObject([
      { id: first, pending_action_id: null, happened_at: PINNED_TIME },
      // The other one still waits, at a place the server has now.
      { id: second, pending_action_id: secondAction },
    ]);
    expect(await readPlaces()).toMatchObject([{ id: action.place.id, pending_action_id: null }]);

    // Discarding the other one takes no place the server has.
    await discard(db, secondAction);
    expect(await readPlaces()).toHaveLength(1);
    expect(await readCheckIns()).toMatchObject([{ id: first }]);
  });

  it('accepted for a place made by an earlier check-in that still waits: the place is sent', async () => {
    const crawlId = await sentCrawl();
    const first = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    const second = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    const firstAction = (await entryOf(first)).action.id;
    const { action } = await entryOf(second);
    await db.transaction(async (tx) => {
      await tx.run('DELETE FROM outbox WHERE id = ?', [action.id]);
      await checkInKind.accepted(tx, action);
    });
    expect(await readPlaces()).toMatchObject([{ pending_action_id: null }]);
    expect(await readCheckIns()).toMatchObject([
      { id: first, pending_action_id: firstAction },
      { id: second, pending_action_id: null },
    ]);
  });

  it('accepted: only its own place stops waiting, not another waiting place of the crawl', async () => {
    const crawlId = await sentCrawl();
    const first = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    const second = await checkIn(db, { crawlId, place: typed('Daktari') });
    const { action } = await entryOf(first);
    const other = (await entryOf(second)).action;
    await db.transaction(async (tx) => {
      await tx.run('DELETE FROM outbox WHERE id = ?', [action.id]);
      await checkInKind.accepted(tx, action);
    });
    expect(await readPlaces()).toMatchObject([
      { id: action.place.id, name: 'Pri Mari', pending_action_id: null },
      { id: other.place.id, name: 'Daktari', pending_action_id: other.id },
    ]);
    expect(await readCheckIns()).toMatchObject([
      { id: first, pending_action_id: null },
      { id: second, pending_action_id: other.id },
    ]);

    // So the other one's discard still takes its place along: the server never had it.
    await discard(db, other.id);
    expect(await readPlaces()).toMatchObject([{ id: action.place.id }]);
    expect(await readPlaces()).toHaveLength(1);
  });

  it('refused: the rows stay as they were, until the entry is discarded', async () => {
    const crawlId = await sentCrawl();
    const checkInId = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    const { action } = await entryOf(checkInId);
    await sent(action.id);
    const places = await readPlaces();
    const checkIns = await readCheckIns();
    await refuseEntry(db, action.id, 'not_in_crawl', 'You are not in this crawl');
    await db.transaction((tx) => checkInKind.refused(tx, action));
    expect(await readPlaces()).toEqual(places);
    expect(await readCheckIns()).toEqual(checkIns);
    expect(checkIns).toMatchObject([{ pending_action_id: action.id }]);

    // A refused entry goes, though it was sent.
    await discard(db, action.id);
    expect(await readPlaces()).toEqual([]);
    expect(await readCheckIns()).toEqual([]);
    expect(await readOutbox()).toEqual([]);
  });
});

describe("discarding a crawl's waiting start", () => {
  it('takes its check-ins, their places and their entries along, and leaves the name', async () => {
    await setName(db, 'Ana');
    const crawlId = await startCrawl(db);
    const start = await startEntryId();
    const first = await checkIn(db, { crawlId, place: { name: 'Pri Mari', position: HERE } });
    await checkIn(db, { crawlId, place: typed('pri mari') });
    await checkIn(db, { crawlId, place: typed('Daktari') });
    await checkIn(db, { crawlId, place: { placeId: (await entryOf(first)).action.place.id } });
    expect((await readOutbox()).map(({ type }) => type)).toEqual([
      'set-name',
      'start-crawl',
      'check-in',
      'check-in',
      'check-in',
      'check-in',
    ]);

    await discard(db, start);

    expect(await readAll()).toEqual({
      crawls: [],
      members: [],
      places: [],
      checkIns: [],
      outbox: [expect.objectContaining({ type: 'set-name', crawl_id: null })],
    });
  });

  it('takes a refused check-in of that crawl along too', async () => {
    const crawlId = await startCrawl(db);
    const start = await startEntryId();
    const checkInId = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    await refuseEntry(db, (await entryOf(checkInId)).action.id, 'crawl_full', 'Too many');
    await discard(db, start);
    expect(await readAll()).toEqual({
      crawls: [],
      members: [],
      places: [],
      checkIns: [],
      outbox: [],
    });
  });

  it('is not possible once a check-in made in it is on its way', async () => {
    const crawlId = await startCrawl(db);
    const start = await startEntryId();
    const checkInId = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    await db.run('UPDATE outbox SET first_sent_at = ? WHERE id = ?', [
      PINNED_TIME,
      (await entryOf(checkInId)).action.id,
    ]);
    const before = await readAll();
    await expect(discard(db, start)).rejects.toThrow(CannotDiscardError);
    expect(await readAll()).toEqual(before);
  });

  it('takes whatever else the device holds of the crawl, with no entry of its own', async () => {
    const crawlId = await startCrawl(db);
    const placeId = await serverPlace(crawlId, 'Pri Mari');
    await serverCheckIn(crawlId, placeId, PINNED_TIME);
    await discard(db, await startEntryId());
    expect(await readAll()).toEqual({
      crawls: [],
      members: [],
      places: [],
      checkIns: [],
      outbox: [],
    });
  });

  it("leaves another crawl's check-ins and places alone", async () => {
    // An ended crawl with a stop, and a refused start with a check-in that was refused with it.
    const ended = newId();
    await db.run('INSERT INTO crawls (id, started_at, ended_at) VALUES (?, ?, ?)', [
      ended,
      PINNED_TIME,
      PINNED_TIME,
    ]);
    const placeId = await serverPlace(ended, 'Pri Mari');
    const theirs = await serverCheckIn(ended, placeId, PINNED_TIME);

    const crawlId = await startCrawl(db);
    await checkIn(db, { crawlId, place: typed('Pri Mari') });
    await discard(db, await startEntryId());

    expect(await readPlaces()).toMatchObject([{ id: placeId, crawl_id: ended }]);
    expect(await readCheckIns()).toMatchObject([{ id: theirs, crawl_id: ended }]);
    expect(await readOutbox()).toEqual([]);
  });
});

describe('what the Stops tab reads', () => {
  it("a member of another crawl on the device is no member of this one: the check-in's own name, once", async () => {
    const crawlId = await sentCrawl();
    const placeId = await serverPlace(crawlId, 'Pri Mari');
    const theirs = await serverCheckIn(crawlId, placeId, PINNED_TIME);
    // Bea is in two other crawls the device holds, under other names, and not in this one.
    for (const [other, name] of [
      ['00000000-0000-7000-8000-00000000c0a1', 'Beatrice'],
      ['00000000-0000-7000-8000-00000000c0a2', 'Bee'],
    ] as const) {
      await db.run('INSERT INTO crawls (id, name, started_at, ended_at) VALUES (?, ?, ?, ?)', [
        other,
        'Another night',
        PINNED_TIME,
        PINNED_TIME,
      ]);
      await db.run(
        "INSERT INTO crawl_members (crawl_id, person_id, name, is_admin, joined_at) VALUES (?, 'bea', ?, 0, ?)",
        [other, name, PINNED_TIME],
      );
    }
    const { result } = await renderDataHook(db, () => useStops(crawlId));
    await waitFor(() => expect(result.current?.stops).toHaveLength(1));
    expect(result.current!.stops[0]!.people).toMatchObject([
      { checkInId: theirs, personId: 'bea', name: 'Bea', isMe: false },
    ]);

    // In this crawl too: now the member's name.
    await db.run(
      "INSERT INTO crawl_members (crawl_id, person_id, name, is_admin, joined_at) VALUES (?, 'bea', 'Bea B.', 0, ?)",
      [crawlId, PINNED_TIME],
    );
    await waitFor(() => expect(result.current!.stops[0]!.people[0]!.name).toBe('Bea B.'));
    expect(result.current!.stops[0]!.people).toHaveLength(1);
  });

  it('a check-in shows at once, waiting, under the name I have now, and follows its entry', async () => {
    await setName(db, 'Ana');
    const crawlId = await sentCrawl();
    const { result } = await renderDataHook(db, () => useStops(crawlId));
    await waitFor(() =>
      expect(result.current).toEqual({ stops: [], current: null, refused: [], restArrives: false }),
    );

    const checkInId = await checkIn(db, { crawlId, place: typed('Pri Mari') });
    const { action } = await entryOf(checkInId);
    await waitFor(() => expect(result.current!.stops).toHaveLength(1));
    expect(result.current!.stops[0]).toEqual({
      id: checkInId,
      placeId: action.place.id,
      placeName: 'Pri Mari',
      arrivedAt: PINNED_TIME,
      leftAt: null,
      isCurrent: true,
      people: [
        {
          checkInId,
          personId: identity.personId,
          name: 'Ana',
          hasName: true,
          isMe: true,
          at: PINNED_TIME,
          count: 1,
          // It waits: it is discarded, not undone.
          undo: null,
        },
      ],
      sendState: 'waiting',
      iAmHere: true,
      checkInPlaceId: action.place.id,
      myUnsent: [{ checkInId, actionId: action.id, onItsWay: false }],
      checkInIds: [checkInId],
      changeVenueWith: null,
    });
    expect(result.current!.current).toBe(result.current!.stops[0]);
    expect(placesToCheckIn(result.current!)).toEqual([
      { placeId: action.place.id, name: 'Pri Mari', isCurrent: true, iAmHere: true },
    ]);

    // A new name shows on the stop, as on the Crew tab.
    await setName(db, 'Anja');
    await waitFor(() => expect(result.current!.stops[0]!.people[0]!.name).toBe('Anja'));

    await db.run('UPDATE outbox SET first_sent_at = ? WHERE id = ?', [PINNED_TIME, action.id]);
    await waitFor(() => expect(result.current!.stops[0]!.myUnsent[0]!.onItsWay).toBe(true));

    await refuseEntry(db, action.id, 'crawl_full', 'This crawl has too many check-ins');
    await waitFor(() => expect(result.current!.stops).toEqual([]));
    expect(result.current!.refused).toEqual([
      {
        checkInId,
        actionId: action.id,
        placeName: 'Pri Mari',
        happenedAt: PINNED_TIME,
        reason: 'This crawl has too many check-ins',
      },
    ]);

    await discard(db, action.id);
    await waitFor(() =>
      expect(result.current).toMatchObject({ stops: [], current: null, refused: [] }),
    );
  });

  it("another member's check-in has their name, and a crawl that is over has no current stop", async () => {
    const crawlId = await sentCrawl();
    const placeId = await serverPlace(crawlId, 'Pri Mari');
    const theirs = await serverCheckIn(crawlId, placeId, PINNED_TIME);
    const { result } = await renderDataHook(db, () => useStops(crawlId));
    await waitFor(() => expect(result.current?.stops).toHaveLength(1));
    // No longer in the crew: the name the check-in was made under.
    expect(result.current!.stops[0]).toMatchObject({
      isCurrent: true,
      iAmHere: false,
      sendState: 'sent',
      people: [{ checkInId: theirs, personId: 'bea', name: 'Bea', isMe: false }],
    });
    await db.run(
      "INSERT INTO crawl_members (crawl_id, person_id, name, is_admin, joined_at) VALUES (?, 'bea', 'Beatrice', 0, ?)",
      [crawlId, PINNED_TIME],
    );
    await waitFor(() => expect(result.current!.stops[0]!.people[0]!.name).toBe('Beatrice'));

    await db.run('UPDATE crawls SET ended_at = ?', [later(30 * MINUTE)]);
    await waitFor(() => expect(result.current!.current).toBeNull());
    expect(result.current!.stops[0]).toMatchObject({
      isCurrent: false,
      leftAt: later(30 * MINUTE),
    });
  });
});

describe('imHereToo: one tap on the stop the crew is at', () => {
  // Bea has checked the crew in at a place, and the server has told this device.
  async function crewAt(name: string, over: { sameAs?: string } = {}) {
    await setName(db, 'Ana');
    const crawlId = await sentCrawl();
    const placeId = await serverPlace(crawlId, name, over);
    const theirs = await serverCheckIn(crawlId, placeId, later(MINUTE));
    clockAt(5 * MINUTE);
    return { crawlId, placeId, theirs };
  }

  it("checks this person in at the stop, waiting: no new place, and after names the crew's check-in", async () => {
    const { crawlId, placeId, theirs } = await crewAt('Daktari');
    expect(await imHereToo(db, { crawlId, placeId })).toBe('done');
    const [, mine] = await readCheckIns();
    expect(mine).toMatchObject({
      crawl_id: crawlId,
      place_id: placeId,
      person_id: identity.personId,
      name: 'Ana',
      happened_at: later(5 * MINUTE),
    });
    expect(mine!.pending_action_id).not.toBeNull();
    expect(await readPlaces()).toHaveLength(1);
    const { row, action } = await entryOf(mine!.id);
    expect(row).toMatchObject({ status: 'waiting', crawl_id: crawlId, depends_on: '[]' });
    expect(action).toMatchObject({ place: { id: placeId, name: 'Daktari' }, after: theirs });
  });

  it("a device whose clock is behind the server's: the person is in the stop after one press", async () => {
    const { crawlId, placeId: first } = await crewAt('Daktari');
    // The crew went on and came back, by the server's clock; the device's says it is earlier.
    const next = await serverPlace(crawlId, 'Union');
    await serverCheckIn(crawlId, next, later(10 * MINUTE));
    const back = await serverCheckIn(crawlId, first, later(20 * MINUTE));
    clockAt(5 * MINUTE);
    expect(await imHereToo(db, { crawlId, placeId: first })).toBe('done');
    const mine = (await readCheckIns()).at(-1)!;
    expect(mine.happened_at).toBe(later(20 * MINUTE + 1));
    // Sent with the device's own clock, for the server to correct.
    expect((await entryOf(mine.id)).action).toMatchObject({
      after: back,
      happenedAt: later(5 * MINUTE),
    });
    // Not a stop of its own before the crew's, and no second check-in.
    expect(await imHereToo(db, { crawlId, placeId: first })).toBe('here-already');
    expect(await readCheckIns()).toHaveLength(4);
  });

  it('writes nothing when the crew has moved on to another place meanwhile', async () => {
    const { crawlId, placeId } = await crewAt('Daktari');
    const next = await serverPlace(crawlId, 'Union');
    await serverCheckIn(crawlId, next, later(3 * MINUTE));
    const before = await readAll();
    expect(await imHereToo(db, { crawlId, placeId })).toBe('moved');
    expect(await readAll()).toEqual(before);
  });

  it('checks in at the stop the crew is at now when it has come back to the place', async () => {
    const { crawlId, placeId } = await crewAt('Daktari');
    const next = await serverPlace(crawlId, 'Union');
    await serverCheckIn(crawlId, next, later(2 * MINUTE));
    await serverCheckIn(crawlId, placeId, later(3 * MINUTE));
    // The crew is at the place again: a check-in there adds the person to the stop it is at now.
    expect(await imHereToo(db, { crawlId, placeId })).toBe('done');
    const stops = await renderDataHook(db, () => useStops(crawlId));
    await waitFor(() => expect(stops.result.current?.stops).toHaveLength(3));
    expect(stops.result.current!.current).toMatchObject({ placeId, iAmHere: true });
    await stops.unmount();
  });

  it('writes nothing when this person is in the stop already, by a check-in that still waits', async () => {
    const { crawlId, placeId } = await crewAt('Daktari');
    expect(await imHereToo(db, { crawlId, placeId })).toBe('done');
    const before = await readAll();
    expect(await imHereToo(db, { crawlId, placeId })).toBe('here-already');
    expect(await readAll()).toEqual(before);
  });

  it('two at the same moment write one check-in', async () => {
    const { crawlId, placeId } = await crewAt('Daktari');
    const outcomes = await Promise.all([
      imHereToo(db, { crawlId, placeId }),
      imHereToo(db, { crawlId, placeId }),
    ]);
    expect(outcomes.sort()).toEqual(['done', 'here-already']);
    expect(await readCheckIns()).toHaveLength(2);
  });

  it('writes nothing in a crawl with no stop', async () => {
    await setName(db, 'Ana');
    const crawlId = await sentCrawl();
    const placeId = await serverPlace(crawlId, 'Daktari');
    expect(await imHereToo(db, { crawlId, placeId })).toBe('moved');
    expect(await readCheckIns()).toEqual([]);
  });

  it('a refused check-in of this person at the place is in no stop: the press checks in', async () => {
    const { crawlId, placeId } = await crewAt('Daktari');
    const refusedId = await checkIn(db, { crawlId, place: { placeId } });
    const { row } = await entryOf(refusedId);
    await refuseEntry(db, row.id, 'crawl_full', 'This crawl has too many check-ins');
    expect(await imHereToo(db, { crawlId, placeId })).toBe('done');
    expect(await readCheckIns()).toHaveLength(3);
  });

  it('a stop at a place merged into another is pressed by the place it shows, and sent with the one its newest check-in has', async () => {
    await setName(db, 'Ana');
    const crawlId = await sentCrawl();
    const first = await serverPlace(crawlId, 'Daktari');
    const second = await serverPlace(crawlId, 'Daktari bar', { sameAs: first });
    await serverCheckIn(crawlId, first, later(MINUTE));
    await serverCheckIn(crawlId, second, later(2 * MINUTE));
    clockAt(5 * MINUTE);
    // The stop shows the first place; the merged one alone is not what the row is of.
    expect(await imHereToo(db, { crawlId, placeId: second })).toBe('moved');
    expect(await imHereToo(db, { crawlId, placeId: first })).toBe('done');
    expect((await readCheckIns()).at(-1)).toMatchObject({ place_id: second });
  });

  it.each([
    ['ended', 'ended_at'],
    ['the person left', 'left_at'],
  ])('rejects in a crawl that %s, and writes nothing', async (_what, column) => {
    const { crawlId, placeId } = await crewAt('Daktari');
    await db.run(`UPDATE crawls SET ${column} = ? WHERE id = ?`, [later(2 * MINUTE), crawlId]);
    const before = await readAll();
    await expect(imHereToo(db, { crawlId, placeId })).rejects.toBeInstanceOf(NotInCrawlError);
    expect(await readAll()).toEqual(before);
  });

  it('rejects in a crawl the device does not hold', async () => {
    await expect(imHereToo(db, { crawlId: newId(), placeId: newId() })).rejects.toBeInstanceOf(
      NotInCrawlError,
    );
  });
});
