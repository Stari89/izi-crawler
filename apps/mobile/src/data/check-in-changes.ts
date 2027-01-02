import type { AppData, CallOutcome } from './app/app-data';
import { venuePlace } from './check-ins';
import type { Queries } from './db/types';

// What a member does to a check-in that was made: undoing one, and changing the venue of the
// stop it is in. Each needs a connection, and the device writes nothing itself: the crawl's feed
// brings the change (see `call` in app/app-data.ts). After a refusal the call has asked for a
// sync, which puts right what this device holds.
//
// Neither is ever made again by itself. A change of venue acts on the stop as it is when the
// call arrives: sent again later it could move a stop that someone has moved since.

// What either can come to besides its own outcomes.
// 'not-yours': this person may not (any more): they are no admin, and the check-in, or the
//   stop's first, is not theirs.
// 'ended': the crawl has ended: nothing is undone or moved after that.
// 'not-found': the server has no such crawl for this person: they are not in it any more.
// 'try-again': the crawl changed under the call three times over; nothing was done.
// 'off': this database has no server to ask (a fixture, no API address, a lost key).
// 'unreached': no answer came. The server may have done it all the same: the next sync tells.
// 'failed': any other answer of the server.
type Common = 'not-yours' | 'ended' | 'not-found' | 'try-again' | 'off' | 'unreached' | 'failed';

// 'undone': the check-in is undone, and the sync that followed has brought it to this device.
// 'undone-unseen': the server did it, and this device shows it with the next sync.
// 'gone': the server has no such check-in (any more): someone undid it already. It is done.
export type UndoCheckInOutcome = 'undone' | 'undone-unseen' | 'gone' | Common;

// 'changed': the stop is at the place, and this device has it.
// 'changed-unseen': the server did it, and this device shows it with the next sync.
// 'stop-changed': the check-in the call named is not there any more. Nothing was moved: the
//   stop may still be there through its other check-ins, so the person looks again.
// 'too-many': the venues of this crawl were changed too many times. It stays so for the rest
//   of the crawl.
// 'place-taken': the place cannot be used (its ID is another crawl's).
// 'no-place': the device holds no such place (any more). Nothing was sent.
// 'place-waits': the place is only on this device: a check-in of the person's own there is not
//   sent (or was refused). Nothing was sent: see `venuePlace`.
export type ChangeVenueOutcome =
  | 'changed'
  | 'changed-unseen'
  | 'stop-changed'
  | 'too-many'
  | 'place-taken'
  | 'no-place'
  | 'place-waits'
  | Common;

const COMMON: Partial<Record<string, Common>> = {
  not_yours: 'not-yours',
  crawl_ended: 'ended',
  crawl_not_found: 'not-found',
  try_again: 'try-again',
};

function outcomeOf<Done extends string, Own extends string>(
  outcome: CallOutcome<unknown>,
  done: Done,
  unseen: Done,
  own: Partial<Record<string, Own>>,
): Done | Own | Common {
  if (outcome.kind === 'ok') return outcome.synced ? done : unseen;
  if (outcome.kind !== 'refused') return outcome.kind;
  const { code } = outcome;
  return (code !== null && (own[code] ?? COMMON[code])) || 'failed';
}

// "Undo check-in", for the member who made it and for an admin. `checkInId` is one the server
// has: a check-in that still waits on this device is discarded, not undone.
export async function undoCheckIn(
  appData: Pick<AppData, 'call'>,
  crawlId: string,
  checkInId: string,
): Promise<UndoCheckInOutcome> {
  const outcome = await appData.call((api, token) => api.undoCheckIn(token, crawlId, checkInId));
  return outcomeOf<'undone' | 'undone-unseen', 'gone'>(outcome, 'undone', 'undone-unseen', {
    check_in_gone: 'gone',
  });
}

// "Change venue", for the member who made the stop's first check-in and for an admin: the stop
// that holds `checkInId` now moves, as a whole, to a place the device holds for the crawl or to
// a new one of the name given. `checkInId` is one the server has.
export async function changeVenue(
  appData: Pick<AppData, 'call'>,
  database: Queries,
  {
    crawlId,
    checkInId,
    place,
  }: { crawlId: string; checkInId: string; place: { placeId: string } | { name: string } },
): Promise<ChangeVenueOutcome> {
  const sent = await venuePlace(database, crawlId, place);
  if (sent === null) return 'no-place';
  if (sent === 'waits') return 'place-waits';
  const outcome = await appData.call((api, token) =>
    api.changeVenue(token, crawlId, checkInId, { place: sent }),
  );
  return outcomeOf<'changed' | 'changed-unseen', 'stop-changed' | 'too-many' | 'place-taken'>(
    outcome,
    'changed',
    'changed-unseen',
    {
      check_in_gone: 'stop-changed',
      too_many_changes: 'too-many',
      place_taken: 'place-taken',
    },
  );
}
