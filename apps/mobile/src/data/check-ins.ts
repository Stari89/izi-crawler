import { compareCheckIns, type PlaceInput, placeNameSchema } from '@izi-crawler/shared';

import { nowIso } from './clock';
import type { Database, Queries } from './db/types';
import { readIdentity } from './identity/identity';
import { newId } from './ids';
import type { ActionKind } from './outbox/action-kinds';
import { enqueue } from './outbox/entries';

// Checking in: the crew is at this place. It needs no connection. The check-in and, when the
// place is new, the place are written on the device at once, marked as waiting, with one outbox
// entry; the sync sends it.

// Where the check-in is: a place the device holds for this crawl, or a new one, typed by the
// person, with the position the device read for it or none.
export type CheckInPlace =
  | { placeId: string }
  | { name: string; position: { lat: number; lng: number; accuracyM: number | null } | null };

// The device does not hold the crawl as one the person is in: it ended, they left it, its start
// was refused, or it is not there.
export class NotInCrawlError extends Error {
  constructor() {
    super('You are not in this crawl');
    this.name = 'NotInCrawlError';
  }
}

// Whether `checkIn` takes it as a new place's name: 1 to 60 characters once the spaces round it
// are gone.
export function isValidPlaceName(name: string): boolean {
  return placeNameSchema.safeParse(name).success;
}

// A name as it is compared: one Unicode form, and capitals folded the same way on every phone,
// whatever its language (through the capitals and back, so that "Straße" is "STRASSE" and a
// dotless i is an i; the dot a capital İ leaves behind is dropped). Accents count: "Žaba" is
// not "Zaba".
const folded = (name: string) =>
  name
    .trim()
    .normalize('NFC')
    .toUpperCase()
    .toLowerCase()
    .normalize('NFC')
    .replaceAll('\u0307', '');

// Whether two names are one place's: the same but for their capitals, in any alphabet.
export function isSameName(a: string, b: string): boolean {
  return folded(a) === folded(b);
}

type PlaceRow = {
  id: string;
  name: string;
  lat: number | null;
  lng: number | null;
  accuracy_m: number | null;
};

const PLACE_COLUMNS = 'id, name, lat, lng, accuracy_m';

const toInput = (row: PlaceRow): PlaceInput => ({
  id: row.id,
  name: row.name,
  lat: row.lat,
  lng: row.lng,
  // Only a position has an accuracy.
  accuracyM: row.lat === null ? null : row.accuracy_m,
});

// The place of the crawl that has this name, if one does. Compared here and not in SQL, whose
// lower() knows only the letters a to z: "Pri Žabi" and "pri žabi" are one place. Of two places
// with one name the server's comes first, then the lower ID: that is no order of time, only
// the same pick every time.
async function placeNamed(db: Queries, crawlId: string, name: string): Promise<PlaceRow | null> {
  const places = await db.all<PlaceRow>(
    `SELECT ${PLACE_COLUMNS} FROM crawl_places
     WHERE crawl_id = ? AND same_as IS NULL
     ORDER BY pending_action_id IS NOT NULL, id`,
    [crawlId],
  );
  return places.find((row) => isSameName(row.name, name)) ?? null;
}

// Whether the crawl has a place of this name already, so that a check-in under the name makes
// no new place: the screen asks before it reads a location, which only a new place needs.
export async function hasPlaceNamed(db: Queries, crawlId: string, name: string): Promise<boolean> {
  return (await placeNamed(db, crawlId, name)) !== null;
}

// The place a change of venue is sent with: one the server has for the crawl, or a new one for
// a name the person typed. A name the crawl has a place for is that place, as in a check-in.
// No position is ever sent, and no location is read: the server keeps the position of a place
// it has and gives a new place the one the stop had, since whoever corrects a name later
// stands somewhere else. Nothing is written here.
// Null when the device holds no such place. 'waits' when the place is only on this device (a
// check-in of the person's own that is not sent, or was refused): sent here, the server would
// make that place with the other stop's position, and the place would keep it for good.
// Rejects with the name schema's ZodError on a bad name.
export async function venuePlace(
  db: Queries,
  crawlId: string,
  place: { placeId: string } | { name: string },
): Promise<PlaceInput | 'waits' | null> {
  type Row = { id: string; name: string; waits: number };
  const columns = 'id, name, pending_action_id IS NOT NULL AS waits';
  const sent = (row: Row) =>
    row.waits === 1
      ? ('waits' as const)
      : { id: row.id, name: row.name, lat: null, lng: null, accuracyM: null };
  if ('placeId' in place) {
    const row = await db.get<Row>(
      `SELECT ${columns} FROM crawl_places WHERE id = ? AND crawl_id = ?`,
      [place.placeId, crawlId],
    );
    return row ? sent(row) : null;
  }
  const name = placeNameSchema.parse(place.name);
  // The server's place of that name before one that is only here, as `placeNamed` has it.
  const places = await db.all<Row>(
    `SELECT ${columns} FROM crawl_places
     WHERE crawl_id = ? AND same_as IS NULL
     ORDER BY pending_action_id IS NOT NULL, id`,
    [crawlId],
  );
  const same = places.find((row) => isSameName(row.name, name));
  return same ? sent(same) : { id: newId(), name, lat: null, lng: null, accuracyM: null };
}

// The place the check-in is at, as the action carries it: whole, also for a place the crawl
// has, so the check-in stands by itself. A name the crawl already has a place for (whatever its
// capitals) is that place: typing a listed pub again must not make a second one.
async function placeFor(
  tx: Queries,
  crawlId: string,
  place: CheckInPlace,
  actionId: string,
): Promise<PlaceInput> {
  if ('placeId' in place) {
    const row = await tx.get<PlaceRow>(
      `SELECT ${PLACE_COLUMNS} FROM crawl_places WHERE id = ? AND crawl_id = ?`,
      [place.placeId, crawlId],
    );
    if (!row) throw new Error('The crawl has no such place');
    return toInput(row);
  }
  const name = placeNameSchema.parse(place.name);
  const same = await placeNamed(tx, crawlId, name);
  if (same) return toInput(same);
  const made: PlaceInput = {
    id: newId(),
    name,
    lat: place.position?.lat ?? null,
    lng: place.position?.lng ?? null,
    accuracyM: place.position?.accuracyM ?? null,
  };
  await tx.run(
    `INSERT INTO crawl_places (id, crawl_id, name, lat, lng, accuracy_m, source, pending_action_id)
     VALUES (?, ?, ?, ?, ?, ?, 'user', ?)`,
    [made.id, crawlId, made.name, made.lat, made.lng, made.accuracyM, actionId],
  );
  return made;
}

// The newest check-in of the crawl the device holds, in the shared order, its own unsent ones
// included. One the server refused is not in the crawl and does not count.
async function newestCheckIn(
  tx: Queries,
  crawlId: string,
): Promise<{ id: string; happenedAt: string } | null> {
  const rows = await tx.all<{ id: string; place_id: string; happened_at: string }>(
    `SELECT c.id, c.place_id, c.happened_at
     FROM check_ins c LEFT JOIN outbox o ON o.id = c.pending_action_id
     WHERE c.crawl_id = ? AND o.status IS NOT 'refused'`,
    [crawlId],
  );
  const ordered = rows
    .map((row) => ({
      id: row.id,
      placeId: row.place_id,
      personId: null,
      happenedAt: row.happened_at,
    }))
    .sort(compareCheckIns);
  const newest = ordered.at(-1);
  return newest ? { id: newest.id, happenedAt: newest.happenedAt } : null;
}

// The time of this device's row of a check-in made now: the device's clock, but never at or
// before the newest check-in the device holds. Those have the server's times, and a device whose
// clock is behind would otherwise put its own row before them: not in the stop the person is
// at, and "I'm here too" would be offered again and again. It is the row's time only, until the
// server's record replaces the row: the action is sent with the device's own clock, which is
// what the server corrects by the difference between the two clocks.
function timeAfter(newest: { happenedAt: string } | null): string {
  const now = nowIso();
  if (newest === null) return now;
  // As times, not as text: a time can be spelled with an offset.
  const held = new Date(newest.happenedAt).getTime();
  return new Date(now).getTime() > held ? now : new Date(held + 1).toISOString();
}

// Returns the check-in's ID. Rejects with NotInCrawlError when the person is not in the crawl as
// far as the device knows, and with the name schema's ZodError on a bad name.
export function checkIn(
  database: Database,
  input: { crawlId: string; place: CheckInPlace },
): Promise<string> {
  return database.transaction((tx) => checkInWithin(tx, input));
}

// The same inside a transaction the caller has open, for a check-in that depends on what the
// caller read there.
export async function checkInWithin(
  tx: Queries,
  { crawlId, place }: { crawlId: string; place: CheckInPlace },
): Promise<string> {
  const identity = await readIdentity(tx);
  if (!identity) throw new Error('Checking in needs an identity');
  // The crawl, if the person is in it: on, not left, and its start not refused.
  const crawl = await tx.get<{ id: string; start_action_id: string | null }>(
    `SELECT c.id, o.id AS start_action_id
     FROM crawls c LEFT JOIN outbox o ON o.id = c.pending_action_id
     WHERE c.id = ? AND c.ended_at IS NULL AND c.left_at IS NULL
       AND o.status IS NOT 'refused'`,
    [crawlId],
  );
  if (!crawl) throw new NotInCrawlError();

  const id = newId();
  const checkInId = newId();
  // Before the row of this check-in is there.
  const newest = await newestCheckIn(tx, crawl.id);
  const after = newest?.id ?? null;
  const happenedAt = nowIso();
  const sent = await placeFor(tx, crawl.id, place, id);
  const me = await tx.get<{ name: string | null }>('SELECT name FROM me WHERE id = 1');
  await tx.run(
    `INSERT INTO check_ins (id, crawl_id, place_id, person_id, name, happened_at, pending_action_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [checkInId, crawl.id, sent.id, identity.personId, me?.name ?? null, timeAfter(newest), id],
  );
  await enqueue(tx, {
    id,
    type: 'check-in',
    happenedAt,
    // A crawl whose start has not reached the server: a check-in into a crawl that is then
    // refused is refused with it, and discarding the start takes the check-in along.
    ...(crawl.start_action_id === null ? {} : { dependsOn: [crawl.start_action_id] }),
    crawlId: crawl.id,
    checkInId,
    place: sent,
    after,
  });
  return checkInId;
}

export const checkInKind: ActionKind = {
  type: 'check-in',
  async discard(tx, action) {
    if (action.type !== 'check-in') return;
    await tx.run('DELETE FROM check_ins WHERE id = ? AND pending_action_id = ?', [
      action.checkInId,
      action.id,
    ]);
    // A place the server has not heard of, once no check-in of the device is at it.
    await tx.run(
      `DELETE FROM crawl_places
       WHERE id = ? AND pending_action_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM check_ins WHERE place_id = crawl_places.id)`,
      [action.place.id],
    );
  },
  // Sent from now on, before its record comes back. For a member the pull that follows brings
  // the record, which replaces the row (with the server's time). Someone who left gets no record
  // until the crawl ends: without this their own check-in would wait for the rest of the night.
  async accepted(tx, action) {
    if (action.type !== 'check-in') return;
    await tx.run('UPDATE check_ins SET pending_action_id = NULL WHERE pending_action_id = ?', [
      action.id,
    ]);
    await tx.run('UPDATE crawl_places SET pending_action_id = NULL WHERE id = ?', [
      action.place.id,
    ]);
  },
  // The row stays, for the screen to show why, until the entry is discarded.
  async refused() {},
};
