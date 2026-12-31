import { createContext, useContext, type ReactNode } from 'react';

import type { Crawl } from '@/sample';

const CrawlContext = createContext<Crawl | null>(null);

// Why a context: only the tab that was opened by its URL gets `crawlId` as a route param.
// A tab reached through the bar gets none, so the tabs layout looks the crawl up once and
// hands it to all four tabs.
export function CrawlProvider({ crawl, children }: { crawl: Crawl; children: ReactNode }) {
  return <CrawlContext.Provider value={crawl}>{children}</CrawlContext.Provider>;
}

export function useCrawl(): Crawl {
  const crawl = useContext(CrawlContext);
  if (!crawl) throw new Error('useCrawl must be used inside a crawl tabs layout');
  return crawl;
}

// For the member's tab routes, which draw a sample crawl or one from the device's database:
// null when the layout above gave no sample crawl.
export function useSampleCrawl(): Crawl | null {
  return useContext(CrawlContext);
}
