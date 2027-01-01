import { createContext, useContext, type ReactNode } from 'react';

import type { Crawl, CrawlDetails, CrawlMember } from '@/data/crawls';

export type RealCrawl = { crawl: Crawl; members: CrawlMember[]; details: CrawlDetails | null };

const RealCrawlContext = createContext<RealCrawl | null>(null);

// A crawl from the device's database, for its four tabs. The tabs layout reads it once with the
// data layer's hook and hands it down, as the sample crawl's layout does (see crawl-context.tsx).
export function RealCrawlProvider({ value, children }: { value: RealCrawl; children: ReactNode }) {
  return <RealCrawlContext.Provider value={value}>{children}</RealCrawlContext.Provider>;
}

export function useRealCrawl(): RealCrawl {
  const value = useContext(RealCrawlContext);
  if (!value) throw new Error('useRealCrawl must be used inside a real crawl tabs layout');
  return value;
}
