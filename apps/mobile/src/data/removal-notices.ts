import { useMemo } from 'react';

import type { Database } from './db/types';
import { useRows } from './use-query';

// The person was removed from a crawl. It is all the device keeps of that crawl: its name and
// start as they were at that moment, and when it happened. Never who removed them.
export type RemovalNotice = {
  crawlId: string;
  crawlName: string | null;
  crawlStartedAt: string;
  removedAt: string;
};

type Row = {
  crawl_id: string;
  crawl_name: string | null;
  crawl_started_at: string;
  removed_at: string;
};

// The notices to show, newest first: for each crawl its last removal, unless the person closed
// it. None for a crawl the device holds: an admin let the person back in since (a feed that is
// read again from its start brings the older removal's record back), and a notice that says
// "you were removed" beside the crawl itself would be wrong.
export function useRemovalNotices(): RemovalNotice[] | undefined {
  const rows = useRows<Row>(
    `SELECT n.crawl_id, n.crawl_name, n.crawl_started_at, n.removed_at
     FROM removal_notices n
     WHERE n.closed = 0
       AND n.removed_at = (SELECT MAX(removed_at) FROM removal_notices WHERE crawl_id = n.crawl_id)
       AND n.crawl_id NOT IN (SELECT id FROM crawls)
     ORDER BY n.removed_at DESC, n.crawl_id`,
    [],
    ['removal_notices', 'crawls'],
  );
  return useMemo(
    () =>
      rows?.map((row) => ({
        crawlId: row.crawl_id,
        crawlName: row.crawl_name,
        crawlStartedAt: row.crawl_started_at,
        removedAt: row.removed_at,
      })),
    [rows],
  );
}

// The close button. Every notice of the crawl the device has is closed, so an older one does
// not take the place of the one that was shown. A later removal from the same crawl is a new
// row, and shows. It is the device's own note and needs no connection.
export async function closeRemovalNotice(database: Database, crawlId: string): Promise<void> {
  await database.run('UPDATE removal_notices SET closed = 1 WHERE crawl_id = ?', [crawlId]);
}
