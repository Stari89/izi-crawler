import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView } from 'react-native';

import { CrawlLists } from '@/components/CrawlLists';
import { HomeCard } from '@/components/HomeCard';
import { Text } from '@/components/ui/text';
import { useAppData } from '@/data/app/AppDataProvider';
import { activeCrawl, crawlTitle, useCrawls } from '@/data/crawls';
import { useDatabase } from '@/data/DatabaseProvider';
import { useMe } from '@/data/me';
import { discard } from '@/data/outbox/outbox';
import { formatDay } from '@/lib/dates';
import { startCrawlFlow } from '@/navigation/start-crawl';
import { colors } from '@/theme/tokens';

// How long the pull-to-refresh spinner stays: the sync itself tells no screen when it is done,
// and what it brings shows by itself.
const REFRESH_MS = 800;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

// The Crawls tab, from the device's database: the crawl the person is in or the offer to start
// one, the starts the server would not take, and the past crawls. Planned crawls come with
// feature 8.
export default function CrawlsScreen() {
  const database = useDatabase();
  const appData = useAppData();
  const me = useMe();
  const crawls = useCrawls();
  const [said, setSaid] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    },
    [],
  );

  const onRefresh = () => {
    appData.requestSync();
    setIsRefreshing(true);
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => setIsRefreshing(false), REFRESH_MS);
  };

  const onStart = async () => {
    // Until the name is read, nothing says whether "Who are you?" comes first.
    if (me === undefined || isStarting) return;
    setIsStarting(true);
    setSaid(null);
    try {
      await startCrawlFlow(database, Boolean(me?.name), 'push');
    } catch (error) {
      setSaid(`Could not start the crawl: ${message(error)}`);
    } finally {
      setIsStarting(false);
    }
  };

  const onDiscard = (crawlId: string) => {
    const actionId = crawls?.find((crawl) => crawl.id === crawlId)?.startActionId;
    if (!actionId) return;
    setSaid(null);
    discard(database, actionId).catch((error: unknown) => {
      setSaid(`Could not discard the crawl: ${message(error)}`);
    });
  };

  const active = crawls ? activeCrawl(crawls) : null;
  const notSent = (crawls ?? [])
    .filter((crawl) => crawl.endedAt === null && crawl.sendState === 'refused')
    .map((crawl) => ({
      id: crawl.id,
      name: crawlTitle(crawl),
      reason: crawl.refusalReason ?? 'the server did not take it',
    }));
  const past = (crawls ?? []).flatMap((crawl) =>
    crawl.endedAt === null
      ? []
      : { id: crawl.id, name: crawlTitle(crawl), line: `Ended ${formatDay(crawl.endedAt)}` },
  );

  return (
    <ScrollView
      testID="crawls-list"
      contentContainerClassName="gap-5 px-5 pb-6 pt-2"
      refreshControl={
        <RefreshControl
          refreshing={isRefreshing}
          onRefresh={onRefresh}
          tintColor={colors.mutedForeground}
          colors={[colors.foreground]}
          progressBackgroundColor={colors.card}
        />
      }
    >
      {/* Nothing is drawn until the crawls are read: the idle card must not flash by. */}
      {crawls !== undefined && (
        <>
          {active ? (
            <HomeCard
              state="active"
              name={crawlTitle(active)}
              // Not `sendState`: that is still "waiting" for a start the server took until its record is pulled.
              line={active.startActionId !== null ? 'Waiting to send' : 'No stops yet'}
              onBack={() =>
                router.push({ pathname: '/crawl/[crawlId]/map', params: { crawlId: active.id } })
              }
            />
          ) : (
            <HomeCard state="idle" onStart={() => void onStart()} />
          )}
          {said !== null && <Text variant="muted">{said}</Text>}
          <CrawlLists
            notSent={notSent}
            onDiscard={onDiscard}
            planned={[]}
            past={past}
            onOpenPlanned={() => {}}
            // The past crawl's own screen comes with "End the crawl" (feature 1, slice 6): until
            // then the row leads nowhere, which is better than "Crawl not found".
            onOpenPast={() => {}}
          />
        </>
      )}
    </ScrollView>
  );
}
