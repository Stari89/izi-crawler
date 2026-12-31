import { router } from 'expo-router';

import { ACTIVE_CRAWL_ID } from '@/sample';

// Where "Start a crawl" leads once the person has a name. Until the real start is built
// (feature 1, slice 5) that is the sample crawl's Location screen.
export function openStartedCrawl(how: 'push' | 'replace'): void {
  router[how]({ pathname: '/crawl/[crawlId]/location', params: { crawlId: ACTIVE_CRAWL_ID } });
}

// "Start a crawl", from the Home card (push) or the plus sheet (replace, the sheet goes). The
// first time, "Who are you?" comes first.
export function startCrawlFlow(hasName: boolean, how: 'push' | 'replace'): void {
  if (hasName) openStartedCrawl(how);
  else router[how]('/who');
}
