import { nowIso } from '../clock';
import type { Queries } from '../db/types';
import { useRows } from '../use-query';

// When the device last heard from the server: the time, by its own clock, a sync cycle last
// pushed and pulled with no failure. A screen that shows what the others do says how old its
// copy is from this while there is no connection ("as of 22:40").

const KEY = 'sync.last_ok_at';

export async function markSyncedNow(db: Queries): Promise<void> {
  await db.run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [KEY, nowIso()]);
}

// Undefined until the device has answered; null when no sync has ended well on this device.
export function useLastSyncAt(): string | null | undefined {
  const rows = useRows<{ value: string }>('SELECT value FROM meta WHERE key = ?', [KEY], ['meta']);
  return rows === undefined ? undefined : (rows[0]?.value ?? null);
}
