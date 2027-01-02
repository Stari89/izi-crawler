/**
 * What `workOutStops` needs of a check-in. A caller's check-ins may carry more.
 *
 * Every ID here is in the one spelling rows and records have (lower case), and every time is one
 * `Date.parse` reads: the server's records are so, and a device's own rows are made by its
 * `newId()` and its clock. These functions compare IDs as they are given.
 */
export type StopCheckIn = {
  id: string;
  placeId: string;
  /** Null once the person who made it has deleted their data. */
  personId: string | null;
  happenedAt: string;
};

/** What `workOutStops` needs of a place: its ID and its merge mark. */
export type StopPlace = { id: string; sameAs?: string | null };

/**
 * One visit of the crawl to a place. A stop is stored nowhere: it is worked out from the
 * check-ins every time, because a check-in that arrives late can start a stop in the past, split
 * one or join two.
 */
export type Stop<C extends StopCheckIn = StopCheckIn> = {
  /**
   * The ID of the stop's first check-in. It changes when a late check-in lands before that one,
   * so nothing is stored against it: an address names any check-in of the stop (`stopOf`).
   */
  id: string;
  /** The place the stop is at: its check-ins' place, with the merge marks followed. */
  placeId: string;
  /** In the shared order; the first one made the stop. */
  checkIns: C[];
  /** When the first check-in happened. */
  arrivedAt: string;
  /** When the next stop began; null for the last stop, which lasts to the crawl's end or is the current one. */
  leftAt: string | null;
};

/**
 * The one order of a crawl's check-ins: by the time they happened, and by ID when two times are
 * equal. The ID is only the tie-break, there so that every device and the server agree; it does
 * not say which happened first.
 */
export function compareCheckIns(a: StopCheckIn, b: StopCheckIn): number {
  const byTime = Date.parse(a.happenedAt) - Date.parse(b.happenedAt);
  if (byTime !== 0) return byTime;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * For each place, the place it counts as: the end of its chain of merge marks. A mark that names
 * a place that is not there is no mark. The marks of a loop are no marks: each place of the loop
 * counts as itself, and a chain that leads into the loop ends at the place it reaches first.
 */
export function followMergeMarks(places: readonly StopPlace[]): Map<string, string> {
  const marks = new Map<string, string | null>();
  for (const place of places) marks.set(place.id, place.sameAs ?? null);
  const ends = new Map<string, string>();
  for (const place of places) {
    const seen = [place.id];
    let at = place.id;
    for (;;) {
      const next = marks.get(at);
      if (next == null || !marks.has(next)) break;
      const loopStart = seen.indexOf(next);
      if (loopStart !== -1) {
        // `seen[loopStart..]` is a loop. Reached from outside, the chain ends where it entered.
        at = loopStart === 0 ? place.id : next;
        break;
      }
      seen.push(next);
      at = next;
    }
    ends.set(place.id, at);
  }
  return ends;
}

/**
 * The crawl's stops, oldest first. A stop is a run of check-ins, next to each other in the shared
 * order, at the same place once the merge marks are followed. A check-in whose place is not among
 * `places` is left out: a device can hold a check-in a page before its place.
 *
 * The API, every device and the fake server call this one function, so they draw the same stops
 * from the same check-ins.
 */
export function workOutStops<C extends StopCheckIn>(
  checkIns: readonly C[],
  places: readonly StopPlace[],
): Stop<C>[] {
  const placeOf = followMergeMarks(places);
  const ordered = checkIns.filter((one) => placeOf.has(one.placeId)).sort(compareCheckIns);
  const stops: Stop<C>[] = [];
  for (const checkIn of ordered) {
    const placeId = placeOf.get(checkIn.placeId)!;
    const last = stops.at(-1);
    if (last && last.placeId === placeId) {
      last.checkIns.push(checkIn);
      continue;
    }
    if (last) last.leftAt = checkIn.happenedAt;
    stops.push({
      id: checkIn.id,
      placeId,
      checkIns: [checkIn],
      arrivedAt: checkIn.happenedAt,
      leftAt: null,
    });
  }
  return stops;
}

/** The stop that holds this check-in now, if any. The wanted ID may come from an address, in any case. */
export function stopOf<C extends StopCheckIn>(
  stops: readonly Stop<C>[],
  checkInId: string,
): Stop<C> | undefined {
  const wanted = checkInId.toLowerCase();
  return stops.find((stop) => stop.checkIns.some((one) => one.id === wanted));
}

/**
 * Who checked in at the stop: the first check-in of each person, in the stop's order. A person
 * with two check-ins there is named once. A check-in of nobody (its person deleted their data)
 * stands by itself: nothing says whether two such are one person's.
 */
export function whoCheckedIn<C extends StopCheckIn>(stop: Stop<C>): C[] {
  const seen = new Set<string>();
  return stop.checkIns.filter((one) => {
    if (one.personId === null) return true;
    if (seen.has(one.personId)) return false;
    seen.add(one.personId);
    return true;
  });
}
