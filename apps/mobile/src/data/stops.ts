import { type Stop, whoCheckedIn, workOutStops } from '@izi-crawler/shared';
import { useMemo } from 'react';

import { isOver } from './crawls';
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
  isMe: boolean;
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

export type StopsCrawl = { endedAt: string | null; leftAt: string | null };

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
  const stops = worked.map((stop, index) => {
    const isLast = index === worked.length - 1;
    return toStop(stop, names, myPersonId, {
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
  myPersonId: string | null,
  { leftAt, isCurrent }: { leftAt: string | null; isCurrent: boolean },
): CrawlStop {
  const isMine = ({ personId }: Held) => personId !== null && personId === myPersonId;
  const isWaiting = ({ row }: Held) => row.pending_action_id !== null && row.status === 'waiting';
  return {
    id: stop.id,
    placeId: stop.placeId,
    placeName: names.get(stop.placeId) ?? '',
    arrivedAt: stop.arrivedAt,
    leftAt,
    isCurrent,
    people: whoCheckedIn(stop).map((one) => ({
      checkInId: one.id,
      personId: one.personId,
      // A member's row has the name they have now; the check-in's own is the one they had then,
      // for someone who is no longer in the crew. Nobody's check-in names nobody.
      name: (one.row.is_member === 1 ? one.row.member_name : one.row.name) ?? SOMEONE,
      isMe: isMine(one),
    })),
    sendState: isWaiting(stop.checkIns[0]!) ? 'waiting' : 'sent',
    iAmHere: stop.checkIns.some(isMine),
    checkInPlaceId: stop.checkIns.at(-1)!.placeId,
    myUnsent: stop.checkIns.filter(isWaiting).map(({ row }) => ({
      checkInId: row.id,
      actionId: row.pending_action_id!,
      onItsWay: row.first_sent_at !== null,
    })),
  };
}

// Undefined until the device has answered; a crawl it does not hold has no stops.
export function useStops(crawlId: string): CrawlStops | undefined {
  const checkIns = useRows<CheckInRow>(
    `SELECT c.id, c.place_id, c.person_id, c.name, c.happened_at, c.pending_action_id,
            m.name AS member_name, m.person_id IS NOT NULL AS is_member,
            o.status, o.refusal_reason, o.first_sent_at
     FROM check_ins c
     LEFT JOIN crawl_members m ON m.crawl_id = c.crawl_id AND m.person_id = c.person_id
     LEFT JOIN outbox o ON o.id = c.pending_action_id
     WHERE c.crawl_id = ?`,
    [crawlId],
    ['check_ins', 'crawl_members', 'outbox'],
  );
  const places = useRows<PlaceRow>(
    'SELECT id, name, same_as FROM crawl_places WHERE crawl_id = ?',
    [crawlId],
    ['crawl_places'],
  );
  const crawls = useRows<{
    ended_at: string | null;
    left_at: string | null;
    person_id: string;
  }>(
    `SELECT c.ended_at, c.left_at, i.person_id
     FROM identity i LEFT JOIN crawls c ON c.id = ?`,
    [crawlId],
    ['crawls', 'identity'],
  );
  return useMemo(() => {
    if (!checkIns || !places || !crawls) return undefined;
    const crawl = crawls[0];
    return buildStops(
      checkIns,
      places,
      { endedAt: crawl?.ended_at ?? null, leftAt: crawl?.left_at ?? null },
      crawl?.person_id ?? null,
    );
  }, [checkIns, places, crawls]);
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
