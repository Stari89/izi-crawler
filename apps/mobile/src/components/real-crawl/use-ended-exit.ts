import { type Href, useGlobalSearchParams, useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';

import type { Crawl } from '@/data/crawls';
import { resetToHome } from '@/navigation/go-home';

// 'past': the crawl had ended before this screen showed it, so the Past crawl takes its place.
// 'blank': the screen shows nothing. Either the crawl ended while this screen showed it and it
// is leaving for Crawls, or the screen is beneath another and waits until it is on top.
export type EndedExit = 'none' | 'past' | 'blank';

// What a screen of a live crawl (its tabs, its settings) does with a crawl that has ended. When
// the end arrives while the crawl is open, the whole stack is reset to Crawls. A replace would
// not do: with the tabs and the settings both open, each would put its own Crawls there. Only
// the screen on top acts; one beneath it does when it comes to the top, if it ever does. A
// redirect from beneath would take the place of the screen on top.
export function useEndedExit(crawl: Crawl | null | undefined): EndedExit {
  const isFocused = useIsFocused();
  // "Live" is remembered with the database it was seen in: a fixture a later address names is
  // another database, and a crawl that has ended there did not end while this screen showed it.
  const { fixture } = useGlobalSearchParams<{ fixture?: string }>();
  const source = typeof fixture === 'string' ? fixture : '';
  const [liveIn, setLiveIn] = useState<string | null>(null);
  const isLive = crawl != null && crawl.endedAt === null && crawl.sendState !== 'refused';
  if (isLive && liveIn !== source) setLiveIn(source);
  const isEnded = crawl != null && crawl.endedAt !== null;
  const isLeaving = isEnded && liveIn === source;
  useEffect(() => {
    if (isLeaving && isFocused) resetToHome();
  }, [isLeaving, isFocused]);
  if (!isEnded) return 'none';
  return isLeaving || !isFocused ? 'blank' : 'past';
}

// A screen of the same crawl, for a redirect. A fixture is chosen by the address alone, so the
// address a fixture's screen leads to has to name it again.
export function useCrawlHref(crawlId: string, screen: 'map' | 'past'): Href {
  const { fixture } = useGlobalSearchParams<{ fixture?: string }>();
  const params = typeof fixture === 'string' ? { crawlId, fixture } : { crawlId };
  return screen === 'map'
    ? { pathname: '/crawl/[crawlId]/map', params }
    : { pathname: '/crawl/[crawlId]/past', params };
}
