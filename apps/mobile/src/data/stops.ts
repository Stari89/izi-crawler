import { type Stop, whoCheckedIn, workOutStops } from '@izi-crawler/shared';
import { useMemo } from 'react';

import { checkInWithin, NotInCrawlError } from './check-ins';
import { isOver } from './crawls';
import type { Database, Queries } from './db/types';
import { useRows } from './use-query';

// A crawl's stops, for its screens. A stop is stored nowhere: it is worked out here, from the
// check-ins and places the device holds, by the one function the server uses too.

// What stands for whoever made a check-in when nothing names them: they deleted their data.
export const SOMEONE = 'Someone';

export type StopPerson = {
  // Their first check-in at the stop.
  checkInId: string;
  // Null once the person deleted their data.
  personId: string | null;
  // The member's name as it is now, else the name the check-in was made under, else SOMEONE.
  name: string;
  // False when nothing names them (`name` is then SOMEONE): they deleted their data, or the
  // device holds no name for them at this moment. A screen draws no name and no initial then.
  hasName: boolean;
  isMe: boolean;
  // When they first checked in here.
  at: string;
  // How many check-ins of theirs the stop holds: two made with no connection are both facts.
  count: number;
  // The check-in "Undo check-in" on their row takes, when this person may undo one: the newest
  // of theirs here that the server has. Null when they may not, or when none has been sent.
  undo: string | null;
};

// A check-in of this person's own that has not been sent: what "Discard" takes.
export type UnsentCheckIn = {
  checkInId: string;
  actionId: string;
  // A try to send it has gone out: it may have reached the server, so it cannot be discarded
  // until the server answers.
  onItsWay: boolean;
};

export type CrawlStop = {
  // The ID of the stop's first check-in. It can change (a late check-in lands before it), so it
  // is a list key and nothing more.
  id: string;
  placeId: string;
  placeName: string;
  arrivedAt: string;
  // When the crew moved on, or the crawl ended. Null for the stop the crew is at, and for the
  // last stop of a crawl this person left before it ended.
  leftAt: string | null;
  // The stop the crew is at now: the last one of a crawl that is on.
  isCurrent: boolean;
  // Each person once, in the order of their first check-in here. The first made the stop.
  people: StopPerson[];
  // Waiting when the check-in that made the stop has not been sent: nobody else has the stop.
  sendState: 'sent' | 'waiting';
  // This person has a check-in here, sent or waiting.
  iAmHere: boolean;
  // The place a check-in into this stop is sent with: that of its newest check-in, as stored.
  checkInPlaceId: string;
  myUnsent: UnsentCheckIn[];
  // Every check-in of the stop, in its order. An address names a stop by any of them.
  checkInIds: string[];
  // The check-in "Change venue" names, when this person may change the stop's venue: the first
  // of the stop that the server has. Null when they may not, or when the server has none of it.
  changeVenueWith: string | null;
};

// A check-in of this person's that the server refused. It is not in the crawl and in no stop.
export type RefusedCheckIn = {
  checkInId: string;
  actionId: string;
  placeName: string;
  happenedAt: string;
  reason: string;
};

export type CrawlStops = {
  // Oldest first.
  stops: CrawlStop[];
  current: CrawlStop | null;
  // Newest first.
  refused: RefusedCheckIn[];
};

export type CheckInRow = {
  id: string;
  place_id: string;
  person_id: string | null;
  name: string | null;
  happened_at: string;
  pending_action_id: string | null;
  member_name: string | null;
  is_member: number;
  status: 'waiting' | 'refused' | null;
  refusal_reason: string | null;
  first_sent_at: string | null;
};

export type PlaceRow = { id: string; name: string; same_as: string | null };

// `iAm`: what the person is in the crawl as the device holds it. Null when they are no member
// of it (they left, or the device has no row of theirs): then nothing may be changed.
export type StopsCrawl = {
  endedAt: string | null;
  leftAt: string | null;
  iAm?: 'admin' | 'member' | null;
};

// What this person may change in the crawl, as the server judges it: nothing in a crawl that is
// over for them; an admin every check-in and every stop's venue; a plain member their own
// check-ins, and the venue of a stop whose first check-in is theirs.
type Rights = { myPersonId: string | null; may: 'all' | 'own' | 'nothing' };

type Held = {
  id: string;
  placeId: string;
  personId: string | null;
  happenedAt: string;
  row: CheckInRow;
};

const NO_REASON = 'The server did not accept this';

export function buildStops(
  checkIns: readonly CheckInRow[],
  places: readonly PlaceRow[],
  crawl: StopsCrawl,
  myPersonId: string | null,
): CrawlStops {
  const names = new Map(places.map((place) => [place.id, place.name]));
  const inCrawl: Held[] = [];
  const refused: RefusedCheckIn[] = [];
  for (const row of checkIns) {
    if (row.status === 'refused' && row.pending_action_id !== null) {
      refused.push({
        checkInId: row.id,
        actionId: row.pending_action_id,
        placeName: names.get(row.place_id) ?? '',
        happenedAt: row.happened_at,
        reason: row.refusal_reason ?? NO_REASON,
      });
      continue;
    }
    inCrawl.push({
      id: row.id,
      placeId: row.place_id,
      personId: row.person_id,
      happenedAt: row.happened_at,
      row,
    });
  }
  const worked = workOutStops(
    inCrawl,
    places.map((place) => ({ id: place.id, sameAs: place.same_as })),
  );
  const isOn = !isOver(crawl);
  const iAm = crawl.iAm ?? null;
  const rights: Rights = {
    myPersonId,
    may: !isOn || iAm === null ? 'nothing' : iAm === 'admin' ? 'all' : 'own',
  };
  const stops = worked.map((stop, index) => {
    const isLast = index === worked.length - 1;
    return toStop(stop, names, rights, {
      leftAt: stop.leftAt ?? (isLast ? crawl.endedAt : null),
      isCurrent: isLast && isOn,
    });
  });
  refused.sort((a, b) => Date.parse(b.happenedAt) - Date.parse(a.happenedAt));
  return { stops, current: stops.find((stop) => stop.isCurrent) ?? null, refused };
}

function toStop(
  stop: Stop<Held>,
  names: ReadonlyMap<string, string>,
  { myPersonId, may }: Rights,
  { leftAt, isCurrent }: { leftAt: string | null; isCurrent: boolean },
): CrawlStop {
  const isMine = ({ personId }: Held) => personId !== null && personId === myPersonId;
  const isWaiting = ({ row }: Held) => row.pending_action_id !== null && row.status === 'waiting';
  // The server has it, as far as the device knows: only such a check-in can be named in a call.
  const isSent = ({ row }: Held) => row.pending_action_id === null;
  const mayChange = (one: Held) => may === 'all' || (may === 'own' && isMine(one));
  // The server judges the right to the venue by the stop's first check-in as it has the stop,
  // and this person's unsent check-ins are not in it.
  const firstSent = stop.checkIns.find(isSent);
  // The person's check-ins here: all of one person's, or the one of nobody's by itself.
  const ofSame = (one: Held) =>
    one.personId === null
      ? [one]
      : stop.checkIns.filter((other) => other.personId === one.personId);
  return {
    id: stop.id,
    placeId: stop.placeId,
    placeName: names.get(stop.placeId) ?? '',
    arrivedAt: stop.arrivedAt,
    leftAt,
    isCurrent,
    people: whoCheckedIn(stop).map((one) => {
      // A member's row has the name they have now; the check-in's own is the one they had then,
      // for someone who is no longer in the crew. Nobody's check-in names nobody.
      const name = one.row.is_member === 1 ? one.row.member_name : one.row.name;
      return {
        checkInId: one.id,
        personId: one.personId,
        name: name ?? SOMEONE,
        hasName: name !== null,
        isMe: isMine(one),
        at: one.happenedAt,
        count: ofSame(one).length,
        undo: mayChange(one) ? (ofSame(one).findLast(isSent)?.id ?? null) : null,
      };
    }),
    sendState: isWaiting(stop.checkIns[0]!) ? 'waiting' : 'sent',
    iAmHere: stop.checkIns.some(isMine),
    checkInPlaceId: stop.checkIns.at(-1)!.placeId,
    myUnsent: stop.checkIns.filter(isWaiting).map(({ row }) => ({
      checkInId: row.id,
      actionId: row.pending_action_id!,
      onItsWay: row.first_sent_at !== null,
    })),
    checkInIds: stop.checkIns.map((one) => one.id),
    changeVenueWith: firstSent && mayChange(firstSent) ? firstSent.id : null,
  };
}

// The stop that holds this check-in now, whichever of its check-ins that is. A stop has no ID
// of its own that lasts: a late check-in can become its first.
export function stopWith({ stops }: CrawlStops, checkInId: string): CrawlStop | undefined {
  const wanted = checkInId.toLowerCase();
  return stops.find((stop) => stop.checkInIds.includes(wanted));
}

const CHECK_INS_SQL = `SELECT c.id, c.place_id, c.person_id, c.name, c.happened_at, c.pending_action_id,
            m.name AS member_name, m.person_id IS NOT NULL AS is_member,
            o.status, o.refusal_reason, o.first_sent_at
     FROM check_ins c
     LEFT JOIN crawl_members m ON m.crawl_id = c.crawl_id AND m.person_id = c.person_id
     LEFT JOIN outbox o ON o.id = c.pending_action_id
     WHERE c.crawl_id = ?`;
const PLACES_SQL = 'SELECT id, name, same_as FROM crawl_places WHERE crawl_id = ?';
// One row whatever the crawl: the person, and the crawl if the device holds it.
// The invite code is the row's own, not `useCrawl().details`, which hides it once the crawl
// has ended: here it says whether the end has been read (below).
// `is_admin` is null when the device holds no member row of the person in that crawl.
const CRAWL_SQL = `SELECT c.id, c.ended_at, c.left_at, i.person_id, d.invite_code, m.is_admin
     FROM identity i LEFT JOIN crawls c ON c.id = ?
     LEFT JOIN crawl_details d ON d.crawl_id = c.id
     LEFT JOIN crawl_members m ON m.crawl_id = c.id AND m.person_id = i.person_id`;

type CrawlRow = {
  id: string | null;
  ended_at: string | null;
  left_at: string | null;
  person_id: string;
  invite_code: string | null;
  is_admin: number | null;
};

// The stops of a crawl as the device holds it. `restArrives`: the person left the crawl and the
// device has not read it to its end, so the stops are those up to their leaving and the last
// one has no end.
export type HeldStops = CrawlStops & { restArrives: boolean };

// Someone who left gets the crawl's end on their own feed first and the rest of the crawl's
// feed in a request after it, which can fail or wait for a connection. Until that is read the
// device holds the stops as they were when the person left, and the crawl's end is not the end
// of the last of them. The end's last record takes the invite code away, so a code that is
// still held says the crawl's feed has not been read to its end.
function restArrives(crawl: CrawlRow | undefined): boolean {
  if (!crawl || crawl.left_at === null) return false;
  return crawl.ended_at === null || crawl.invite_code !== null;
}

function stopsFrom(
  checkIns: readonly CheckInRow[],
  places: readonly PlaceRow[],
  crawl: CrawlRow | undefined,
): HeldStops {
  const rest = restArrives(crawl);
  const stops = buildStops(
    checkIns,
    places,
    {
      endedAt: rest ? null : (crawl?.ended_at ?? null),
      leftAt: crawl?.left_at ?? null,
      iAm: crawl?.is_admin == null ? null : crawl.is_admin === 1 ? 'admin' : 'member',
    },
    crawl?.person_id ?? null,
  );
  return { ...stops, restArrives: rest };
}

// Undefined until the device has answered; a crawl it does not hold has no stops.
export function useStops(crawlId: string): HeldStops | undefined {
  const checkIns = useRows<CheckInRow>(
    CHECK_INS_SQL,
    [crawlId],
    ['check_ins', 'crawl_members', 'outbox'],
  );
  const places = useRows<PlaceRow>(PLACES_SQL, [crawlId], ['crawl_places']);
  const crawls = useRows<CrawlRow>(
    CRAWL_SQL,
    [crawlId],
    ['crawls', 'identity', 'crawl_details', 'crawl_members'],
  );
  return useMemo(() => {
    if (!checkIns || !places || !crawls) return undefined;
    return stopsFrom(checkIns, places, crawls[0]);
  }, [checkIns, places, crawls]);
}

// "I'm here too": one tap that adds this person to the stop the crew is at, with no second
// stop. `placeId` is the place of the stop the person pressed it on (`CrawlStop.placeId`).
// - 'done': checked in, waiting to be sent.
// - 'moved': the crew is no longer at that place (another check-in arrived under the finger).
//   Nothing is written: a check-in there now would move the whole crew back.
// - 'here-already': the person has a check-in in that stop. Nothing is written.
export type ImHereTooOutcome = 'done' | 'moved' | 'here-already';

// Rejects with NotInCrawlError when the person is not in the crawl as far as the device knows.
export function imHereToo(
  database: Database,
  { crawlId, placeId }: { crawlId: string; placeId: string },
): Promise<ImHereTooOutcome> {
  // The stops are worked out again inside the transaction that writes the check-in, so what is
  // checked and what is written are of one moment.
  return database.transaction(async (tx: Queries) => {
    const crawl = await tx.get<CrawlRow>(CRAWL_SQL, [crawlId]);
    if (!crawl || crawl.id === null || isOver({ endedAt: crawl.ended_at, leftAt: crawl.left_at })) {
      throw new NotInCrawlError();
    }
    const { current } = stopsFrom(
      await tx.all<CheckInRow>(CHECK_INS_SQL, [crawlId]),
      await tx.all<PlaceRow>(PLACES_SQL, [crawlId]),
      crawl,
    );
    if (current === null || current.placeId !== placeId) return 'moved';
    if (current.iAmHere) return 'here-already';
    // With the place the stop's newest check-in has, as it is stored: after a merge the crew's
    // later check-ins stay with the later place, and come back with it when the merge is undone.
    await checkInWithin(tx, { crawlId, place: { placeId: current.checkInPlaceId } });
    return 'done';
  });
}

// A place the crawl has been at, for the Check in screen.
export type PlaceToCheckIn = {
  // What `checkIn` takes.
  placeId: string;
  name: string;
  // The crew is here now.
  isCurrent: boolean;
  // The crew is here now, and so is this person: there is nothing to check in.
  iAmHere: boolean;
};

// The places that have a stop now, the most recently visited first, each once.
export function placesToCheckIn({ stops }: CrawlStops): PlaceToCheckIn[] {
  const seen = new Set<string>();
  const places: PlaceToCheckIn[] = [];
  for (const stop of [...stops].reverse()) {
    if (seen.has(stop.placeId)) continue;
    seen.add(stop.placeId);
    places.push({
      // A check-in into the stop the crew is at goes with the place its newest check-in has.
      placeId: stop.isCurrent ? stop.checkInPlaceId : stop.placeId,
      name: stop.placeName,
      isCurrent: stop.isCurrent,
      iAmHere: stop.isCurrent && stop.iAmHere,
    });
  }
  return places;
}
