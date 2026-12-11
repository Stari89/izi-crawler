import { router } from 'expo-router';

type Mode = 'member' | 'observer';

// Opens a stop: members under /crawl, observers under /observe.
export function openStop(mode: Mode, crawlId: string, stopId: string) {
  if (mode === 'member') {
    router.push({ pathname: '/crawl/[crawlId]/stop/[stopId]', params: { crawlId, stopId } });
  } else {
    router.push({ pathname: '/observe/[crawlId]/stop/[stopId]', params: { crawlId, stopId } });
  }
}

// Opens the Stops tab, from the crew strip.
export function openStopsTab(mode: Mode, crawlId: string) {
  if (mode === 'member') {
    router.navigate({ pathname: '/crawl/[crawlId]/stops', params: { crawlId } });
  } else {
    router.navigate({ pathname: '/observe/[crawlId]/stops', params: { crawlId } });
  }
}
