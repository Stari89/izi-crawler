import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

import { type CrawlJoinRequest, useRequestsToAnswer } from '@/data/crawl-join-requests';
import type { Crawl, CrawlDetails, CrawlMember } from '@/data/crawls';
import { type CrawlStops, useStops } from '@/data/stops';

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

// The requests to join the crawl that wait for this person's answer, for the Crew tab and for
// the count on its icon: one list, so the two never disagree.
export type RequestsToAnswer = {
  // Those this person may answer and has not answered from here.
  waiting: CrawlJoinRequest[];
  // Still on the device, answered or not: a line about the next sync is over once it has gone.
  isOnDevice: (requestId: string) => boolean;
  // Answered from here, or the server said it no longer waits: off the list at once, also when
  // the sync that takes the row away has not run. A second press would only be refused.
  markAnswered: (requestId: string) => void;
};

const RequestsContext = createContext<RequestsToAnswer | null>(null);

export function RequestsToAnswerProvider({
  crawlId,
  children,
}: {
  crawlId: string;
  children: (requests: RequestsToAnswer) => ReactNode;
}) {
  const held = useRequestsToAnswer(crawlId);
  const [answered, setAnswered] = useState<readonly string[]>([]);
  const value = useMemo<RequestsToAnswer>(() => {
    const all = held ?? [];
    return {
      waiting: all.filter(({ id }) => !answered.includes(id)),
      isOnDevice: (requestId) => all.some(({ id }) => id === requestId),
      markAnswered: (requestId) =>
        setAnswered((now) => (now.includes(requestId) ? now : [...now, requestId])),
    };
  }, [held, answered]);
  return <RequestsContext.Provider value={value}>{children(value)}</RequestsContext.Provider>;
}

export function useRequestsOfRealCrawl(): RequestsToAnswer {
  const value = useContext(RequestsContext);
  if (!value)
    throw new Error('useRequestsOfRealCrawl must be used inside a real crawl tabs layout');
  return value;
}

// The crawl's stops, for its tabs: the Stops tab, the crew strip on Map and Chat, and "With the
// crew" on the Crew tab. Read once in the tabs layout, so that they never disagree.
const StopsContext = createContext<{ stops: CrawlStops | undefined } | null>(null);

export function StopsOfRealCrawlProvider({
  crawlId,
  children,
}: {
  crawlId: string;
  children: ReactNode;
}) {
  const stops = useStops(crawlId);
  const value = useMemo(() => ({ stops }), [stops]);
  return <StopsContext.Provider value={value}>{children}</StopsContext.Provider>;
}

// Undefined until the device has answered.
export function useStopsOfRealCrawl(): CrawlStops | undefined {
  const value = useContext(StopsContext);
  if (!value) throw new Error('useStopsOfRealCrawl must be used inside a real crawl tabs layout');
  return value.stops;
}
