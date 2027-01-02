import { type Href, useGlobalSearchParams, useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';

import { type Crawl, isIn, isOver } from '@/data/crawls';
import { resetToHome } from '@/navigation/go-home';

// 'past': the crawl was over for this person before this screen showed it (it had ended, or
// they had left it), so the Past crawl takes its place.
// 'blank': the screen shows nothing. Either the crawl closed while this screen showed it and it
// is leaving for Crawls, or the screen is beneath another and waits until it is on top.
export type EndedExit = 'none' | 'past' | 'blank';

// What a screen of a live crawl (its tabs, its settings, its invite) does when the crawl is no
// longer one the person is in. It closes while the crawl is open in three ways: it ends, the
// person leaves it, or it goes from the device (they were removed from it, or the start was
// discarded). Then the whole stack is reset to Crawls. A replace would not do: with the tabs and
// the settings both open, each would put its own Crawls there. Only the screen on top acts; one
// beneath it does when it comes to the top, if it ever does. A redirect from beneath would take
// the place of the screen on top.
//
// A crawl the device does not have, and never showed here, is the screen's own to handle (not
// found): this answers 'none' for it.
export function useEndedExit(crawl: Crawl | null | undefined): EndedExit {
  const isFocused = useIsFocused();
  // "Live" is remembered with the database it was seen in: a fixture a later address names is
  // another database, and a crawl that is over or missing there did not close while this screen
  // showed it.
  const { fixture } = useGlobalSearchParams<{ fixture?: string }>();
  const source = typeof fixture === 'string' ? fixture : '';
  const [liveIn, setLiveIn] = useState<string | null>(null);
  const isLive = crawl != null && isIn(crawl);
  if (isLive && liveIn !== source) setLiveIn(source);
  const isPast = crawl != null && isOver(crawl);
  // Gone from the device, or over, after this screen showed it live.
  const isLeaving = (isPast || crawl === null) && liveIn === source;
  useEffect(() => {
    if (isLeaving && isFocused) resetToHome();
  }, [isLeaving, isFocused]);
  if (isLeaving) return 'blank';
  if (!isPast) return 'none';
  return isFocused ? 'past' : 'blank';
}

// A screen of the same crawl, for a redirect. A fixture is chosen by the address alone, so the
// address a fixture's screen leads to has to name it again.
export function useCrawlHref(crawlId: string, screen: 'map' | 'stops' | 'past'): Href {
  const { fixture } = useGlobalSearchParams<{ fixture?: string }>();
  const params = typeof fixture === 'string' ? { crawlId, fixture } : { crawlId };
  if (screen === 'map') return { pathname: '/crawl/[crawlId]/map', params };
  if (screen === 'stops') return { pathname: '/crawl/[crawlId]/stops', params };
  return { pathname: '/crawl/[crawlId]/past', params };
}

// The Stop screen of the same crawl, or its "Change venue", for the stop that holds this
// check-in: a stop is named by any of its check-ins. The fixture is named again, as above.
export function useStopHref(crawlId: string): (checkInId: string, venue?: 'venue') => Href {
  const { fixture } = useGlobalSearchParams<{ fixture?: string }>();
  return (checkInId, venue) => {
    const params =
      typeof fixture === 'string'
        ? { crawlId, stopId: checkInId, fixture }
        : { crawlId, stopId: checkInId };
    return venue
      ? { pathname: '/crawl/[crawlId]/stop/[stopId]/venue', params }
      : { pathname: '/crawl/[crawlId]/stop/[stopId]', params };
  };
}
