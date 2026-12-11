import { router } from 'expo-router';

// Opens a stop. The observer's stop screen is /observe/[crawlId]/stop/[stopId], which
// Task 7 adds; until then an observer's press does nothing.
export function openStop(mode: 'member' | 'observer', crawlId: string, stopId: string) {
  if (mode === 'member') {
    router.push({ pathname: '/crawl/[crawlId]/stop/[stopId]', params: { crawlId, stopId } });
  }
}
