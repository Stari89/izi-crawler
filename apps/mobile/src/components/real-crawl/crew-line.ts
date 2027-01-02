import { useOffline } from '@/data/online';
import type { CrawlStop, CrawlStops } from '@/data/stops';
import { useLastSyncAt } from '@/data/sync/last-ok';
import { formatDay, formatDuration, formatTime } from '@/lib/dates';
import { useNow } from '@/lib/use-now';

// Where the crew is, for the strip on the Map and Chat tabs and for Home's card.
export type CrewLine = {
  // "Crew is at Lajbah".
  line: string;
  // How long the crew has been there ("35 min"); with no connection, how old the device's copy
  // is instead ("as of 22:40"): what the others did since has not arrived.
  detail: string;
};

// "as of 22:40", with the day when that was not today.
function asOf(time: string, now: string): string {
  const day = formatDay(time);
  return day === formatDay(now) ? `as of ${formatTime(time)}` : `as of ${day}, ${formatTime(time)}`;
}

// Null before the first stop: there is nothing to say of the crew.
export function crewLine(
  current: CrawlStop | null,
  at: { now: string; offline: boolean; lastSyncAt: string | null },
): CrewLine | null {
  if (current === null) return null;
  const line = `Crew is at ${current.placeName}`;
  if (!at.offline) return { line, detail: formatDuration(current.arrivedAt, at.now) };
  // The later of the last sync that ended well and the stop's own start: the device cannot
  // have known of a stop before it began, and a check-in the person made with no connection
  // is newer than anything the last sync brought.
  const { lastSyncAt } = at;
  const known =
    lastSyncAt !== null && Date.parse(lastSyncAt) > Date.parse(current.arrivedAt)
      ? lastSyncAt
      : current.arrivedAt;
  return { line, detail: asOf(known, at.now) };
}

// Undefined until the device has answered.
export function useCrewLine(stops: CrawlStops | undefined): CrewLine | null | undefined {
  const offline = useOffline();
  const lastSyncAt = useLastSyncAt();
  const now = useNow();
  if (stops === undefined || lastSyncAt === undefined) return undefined;
  return crewLine(stops.current, { now, offline, lastSyncAt });
}
