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

// The identity exists from the first open: the app's root makes it.
export async function setTesterName(database: Database): Promise<void> {
  await setName(database, 'Tester');
}

export async function startDevCrawl(database: Database): Promise<void> {
  await startCrawl(database);
}
