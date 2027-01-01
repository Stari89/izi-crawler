import { router } from 'expo-router';

import { AlreadyInCrawlError, startCrawl } from '@/data/crawls';
import type { Database } from '@/data/db/types';

import { resetToHome } from './go-home';

// Leaves Crawls with the crawl on top of it and nothing else, whatever came before (the plus
// sheet, "Who are you?").
export function openCrawl(crawlId: string): void {
  resetToHome();
  router.push({ pathname: '/crawl/[crawlId]/map', params: { crawlId } });
}

// Leaves Crawls with "Waiting to be let in" on top of it and nothing else: the screens the
// person asked from are gone.
export function openWaiting(): void {
  resetToHome();
  router.push('/join/waiting');
}

// Starts a crawl on the device and opens it. It needs no connection: the start is sent when
// there is one. The Location screen comes back with live location (feature 6).
// A person who is in a crawl already lands on Crawls, whose card leads to that crawl.
export async function openStartedCrawl(database: Database): Promise<void> {
  let crawlId: string;
  try {
    crawlId = await startCrawl(database);
  } catch (error) {
    if (!(error instanceof AlreadyInCrawlError)) throw error;
    resetToHome();
    return;
  }
  openCrawl(crawlId);
}

// "Start a crawl", from the Home card (push) or the plus sheet (replace, the sheet goes). The
// first time, "Who are you?" comes first, and starts the crawl itself.
export async function startCrawlFlow(
  database: Database,
  hasName: boolean,
  how: 'push' | 'replace',
): Promise<void> {
  if (hasName) await openStartedCrawl(database);
  else router[how]('/who');
}
