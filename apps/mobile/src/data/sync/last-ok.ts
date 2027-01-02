import { nowIso } from '../clock';
import type { Queries } from '../db/types';
import { useRows } from '../use-query';

// When the device last heard from the server: the time, by its own clock, a sync cycle last
// pushed and pulled with no failure. A screen that shows what the others do says how old its
// copy is from this while there is no connection ("as of 22:40").

const KEY = 'sync.last_ok_at';

// Written once a minute at most: a screen shows it to the minute, and a crawl that is open
// syncs every few seconds, each write running every query that reads `meta` again.
export async function markSyncedNow(db: Queries): Promise<void> {
  const now = nowIso();
  const held = await db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', [KEY]);
  if (held && sameMinute(held.value, now)) return;
  await db.run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [KEY, now]);
}

// ISO 8601 UTC, so the minute is the first 16 characters. It is the minute of the clock: two
// writes can be a second apart across its turn, and a held time of another minute, a later one
// too (the clock was set back), is written over.
const sameMinute = (a: string, b: string) => a.slice(0, 16) === b.slice(0, 16);

// Undefined until the device has answered; null when no sync has ended well on this device.
export function useLastSyncAt(): string | null | undefined {
  const rows = useRows<{ value: string }>('SELECT value FROM meta WHERE key = ?', [KEY], ['meta']);
  return rows === undefined ? undefined : (rows[0]?.value ?? null);
}
