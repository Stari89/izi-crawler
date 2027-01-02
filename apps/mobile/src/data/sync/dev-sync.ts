import { useMemo } from 'react';

import { startCrawl } from '../crawls';
import type { Database } from '../db/types';
import { setName } from '../me';
import { useRows } from '../use-query';

// What the Dev → Sync screen needs beyond the app's own hooks and actions.

// Null when the device has no identity yet.
export function useIdentity(): { deviceId: string; registered: boolean } | null | undefined {
  const rows = useRows<{ device_id: string; registered_at: string | null }>(
    'SELECT device_id, registered_at FROM identity WHERE id = 1',
    [],
    ['identity'],
  );
  return useMemo(() => {
    if (!rows) return undefined;
    const row = rows[0];
    return row ? { deviceId: row.device_id, registered: row.registered_at !== null } : null;
  }, [rows]);
}

// A crawl's details as the device stores them, one line per crawl that has any, by crawl ID,
// the requests to join it that the device holds, and each feed's position. The rows as they
// are: a screen of the app reads the details through `useCrawl`, which shows no code for an
// ended crawl, and the requests through `useRequestsToAnswer`, which gives only those this
// person may answer. The server sends the device no other. And the removal notices as they are, closed
// ones too: what is left of a crawl the person was removed from.
export function useStoredSyncState():
  | {
      details: Map<string, string>;
      requests: Map<string, string>;
      positions: Map<string, number>;
      removals: string[];
      // Per crawl: how many places and check-ins the device holds, and how many of them wait.
      stops: Map<string, string>;
    }
  | undefined {
  const details = useRows<{
    crawl_id: string;
    invite_code: string | null;
    lets_in: string;
    started_by_name: string | null;
  }>(
    'SELECT crawl_id, invite_code, lets_in, started_by_name FROM crawl_details',
    [],
    ['crawl_details'],
  );
  const requests = useRows<{ crawl_id: string; removed_earlier: number }>(
    'SELECT crawl_id, removed_earlier FROM crawl_join_requests',
    [],
    ['crawl_join_requests'],
  );
  const positions = useRows<{ feed: string; position: number }>(
    'SELECT feed, position FROM feed_positions',
    [],
    ['feed_positions'],
  );
  const removals = useRows<{ crawl_id: string; removed_at: string; closed: number }>(
    'SELECT crawl_id, removed_at, closed FROM removal_notices ORDER BY removed_at',
    [],
    ['removal_notices'],
  );
  const places = useRows<{ crawl_id: string; held: number; unsent: number }>(
    `SELECT crawl_id, count(*) AS held, count(pending_action_id) AS unsent
     FROM crawl_places GROUP BY crawl_id`,
    [],
    ['crawl_places'],
  );
  const checkIns = useRows<{ crawl_id: string; held: number; unsent: number }>(
    `SELECT crawl_id, count(*) AS held, count(pending_action_id) AS unsent
     FROM check_ins GROUP BY crawl_id`,
    [],
    ['check_ins'],
  );
  return useMemo(() => {
    if (!details || !requests || !positions || !removals || !places || !checkIns) return undefined;
    const counted = (row: { held: number; unsent: number } | undefined) =>
      row === undefined
        ? '0'
        : row.unsent > 0
          ? `${row.held} (${row.unsent} not sent)`
          : `${row.held}`;
    const crawlIds = new Set([...places, ...checkIns].map((row) => row.crawl_id));
    // How many, not who: this screen is in every build, and a plain member is not shown the
    // names of those only an admin may answer.
    const held = new Map<string, { all: number; removed: number }>();
    for (const row of requests) {
      const count = held.get(row.crawl_id) ?? { all: 0, removed: 0 };
      count.all += 1;
      if (row.removed_earlier === 1) count.removed += 1;
      held.set(row.crawl_id, count);
    }
    return {
      requests: new Map(
        [...held].map(([crawlId, { all, removed }]) => [
          crawlId,
          removed > 0 ? `${all} (${removed} removed earlier)` : String(all),
        ]),
      ),
      details: new Map(
        details.map((row) => [
          row.crawl_id,
          `code ${row.invite_code ?? 'none'}, ${row.lets_in} let in, started by ${row.started_by_name ?? 'nobody known'}`,
        ]),
      ),
      positions: new Map(positions.map((row) => [row.feed, row.position])),
      stops: new Map(
        [...crawlIds].map((crawlId) => [
          crawlId,
          `${counted(places.find((row) => row.crawl_id === crawlId))} places, ${counted(
            checkIns.find((row) => row.crawl_id === crawlId),
          )} check-ins`,
        ]),
      ),
      removals: removals.map(
        (row) =>
          `${row.crawl_id.slice(0, 8)} at ${row.removed_at}${row.closed === 1 ? ' (closed)' : ''}`,
      ),
    };
  }, [details, requests, positions, removals, places, checkIns]);
}

// The identity exists from the first open: the app's root makes it.
export async function setTesterName(database: Database): Promise<void> {
  await setName(database, 'Tester');
}

export async function startDevCrawl(database: Database): Promise<void> {
  await startCrawl(database);
}
