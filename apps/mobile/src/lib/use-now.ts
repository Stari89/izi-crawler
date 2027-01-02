import { useEffect, useState } from 'react';

import { nowIso } from '@/data/clock';

// The time now, by the app's clock (which fixtures and tests pin), read again every `everyMs`
// while the component is mounted: for a line that says how long something has lasted.
export function useNow(everyMs = 30000): string {
  const [now, setNow] = useState(nowIso);
  useEffect(() => {
    const timer = setInterval(() => setNow(nowIso()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}
