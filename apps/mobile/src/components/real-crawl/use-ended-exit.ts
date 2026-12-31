import { type Href, useGlobalSearchParams, useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';

import type { Crawl } from '@/data/crawls';
import { resetToHome } from '@/navigation/go-home';

// 'past': the crawl had ended before this screen showed it, so the Past crawl takes its place.
// 'home': the crawl ended while this screen showed it, and the screen is leaving for Crawls.
export type EndedExit = 'none' | 'past' | 'home';

// What a screen of a live crawl (its tabs, its settings) does with a crawl that has ended. When
// the end arrives while the crawl is open, the whole stack is reset to Crawls. A replace would
// not do: with the tabs and the settings both open, each would put its own Crawls there. Only
// the screen on top resets; one beneath it does when it comes to the top, if it ever does.
export function useEndedExit(crawl: Crawl | null | undefined): EndedExit {
  const isFocused = useIsFocused();
  const [wasLive, setWasLive] = useState(false);
  const isLive = crawl != null && crawl.endedAt === null && crawl.sendState !== 'refused';
  if (isLive && !wasLive) setWasLive(true);
  const isEnded = crawl != null && crawl.endedAt !== null;
  const exit: EndedExit = !isEnded ? 'none' : wasLive ? 'home' : 'past';
  useEffect(() => {
    if (exit === 'home' && isFocused) resetToHome();
  }, [exit, isFocused]);
  return exit;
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
