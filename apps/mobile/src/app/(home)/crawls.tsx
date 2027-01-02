import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView } from 'react-native';

import { CrawlLists } from '@/components/CrawlLists';
import { HomeCard } from '@/components/HomeCard';
import { inviteCardLine } from '@/components/InviteCard';
import {
  askLine,
  cancelLine,
  isAboutNextSync,
  NEEDS_CONNECTION,
  waitingLine,
} from '@/components/join-lines';
import { useCrewLine } from '@/components/real-crawl/crew-line';
import { RemovalNotice } from '@/components/RemovalNotice';
import { Text } from '@/components/ui/text';
import { useAppData } from '@/data/app/AppDataProvider';
import { activeCrawl, crawlTitle, isIn, isOver, useCrawls } from '@/data/crawls';
import { useDatabase } from '@/data/DatabaseProvider';
import { askToJoin, cancelJoinRequest, useMyJoinRequest } from '@/data/join-requests';
import { useMe } from '@/data/me';
import { useOffline } from '@/data/online';
import { discard } from '@/data/outbox/outbox';
import { closeRemovalNotice, useRemovalNotices } from '@/data/removal-notices';
import { useStops } from '@/data/stops';
import { useLivePull } from '@/data/sync/use-live-pull';
import { formatDay } from '@/lib/dates';
import { startCrawlFlow } from '@/navigation/start-crawl';
import { colors } from '@/theme/tokens';

// How long the pull-to-refresh spinner stays: the sync itself tells no screen when it is done,
// and what it brings shows by itself.
const REFRESH_MS = 800;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

// The Crawls tab, from the device's database: the crawls the person was removed from (one line
// each, until it is closed), the crawl the person is in or the offer to start one, the starts
// the server would not take, and the past crawls, those the person left among them. Planned
// crawls come with feature 8.
export default function CrawlsScreen() {
  const database = useDatabase();
  const appData = useAppData();
  const me = useMe();
  const crawls = useCrawls();
  const request = useMyJoinRequest();
  const removals = useRemovalNotices();
  const offline = useOffline();
  // While a request waits, the answer is asked for every few seconds. So is news of the crawl
  // the person is in, which can end, or close for them, while its card is here.
  const isInSentCrawl = crawls?.some((crawl) => isIn(crawl) && crawl.sendState === 'sent');
  useLivePull(request?.status === 'waiting' || isInSentCrawl === true);
  // "It shows here after the next sync" is said of the request as it was at the press: it goes
  // when the request changes. Every other line stays until the next press.
  const shownRequest = request ? `${request.id} ${request.status}` : null;
  const [saying, setSaying] = useState<{ text: string; about: string | null } | null>(null);
  const setSaid = (text: string | null) =>
    setSaying(text === null ? null : { text, about: shownRequest });
  const isStale = saying && isAboutNextSync(saying.text) && saying.about !== shownRequest;
  const said = saying && !isStale ? saying.text : null;
  const [isAnswering, setIsAnswering] = useState(false);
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

  // "Cancel", "Ask again" and the close button: each needs a connection, and the feed brings
  // what it did.
  const onRequest = async (work: () => Promise<string | null>, fault: string) => {
    if (isAnswering) return;
    setIsAnswering(true);
    setSaid(null);
    try {
      setSaid(await work());
    } catch (error) {
      setSaid(`${fault}: ${message(error)}`);
    } finally {
      setIsAnswering(false);
    }
  };

  const active = crawls ? activeCrawl(crawls) : null;
  // The crew's stop, for the card's line. A crawl the device does not hold has none.
  const crew = useCrewLine(useStops(active?.id ?? ''));
  // A request that was let in or whose crawl ended shows no card.
  const asked =
    request && (request.status === 'waiting' || request.status === 'declined') ? request : null;
  const askedCard = asked && {
    name: crawlTitle({ name: asked.crawlName, startedAt: asked.crawlStartedAt }),
    crawlLine: inviteCardLine({
      name: asked.crawlName,
      startedAt: asked.crawlStartedAt,
      startedByName: asked.startedByName,
      memberCount: asked.memberCount,
    }),
    note: offline ? NEEDS_CONNECTION : null,
    disabled: offline || isAnswering,
  };
  const onCloseRemoval = (crawlId: string) => {
    setSaid(null);
    closeRemovalNotice(database, crawlId).catch((error: unknown) => {
      setSaid(`Could not close it: ${message(error)}`);
    });
  };

  const notSent = (crawls ?? [])
    .filter((crawl) => !isOver(crawl) && crawl.sendState === 'refused')
    .map((crawl) => ({
      id: crawl.id,
      name: crawlTitle(crawl),
      reason: crawl.refusalReason ?? 'the server did not take it',
    }));
  // A crawl the person left is a past crawl at once. Until it ends its row says so, in place of
  // the day it ended.
  const past = (crawls ?? []).flatMap((crawl) =>
    isOver(crawl)
      ? {
          id: crawl.id,
          name: crawlTitle(crawl),
          line:
            crawl.endedAt === null ? 'You left this crawl' : `Ended ${formatDay(crawl.endedAt)}`,
        }
      : [],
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
      {crawls !== undefined && request !== undefined && removals !== undefined && (
        <>
          {removals.map((removal) => (
            <RemovalNotice
              key={removal.crawlId}
              name={crawlTitle({ name: removal.crawlName, startedAt: removal.crawlStartedAt })}
              onClose={() => onCloseRemoval(removal.crawlId)}
            />
          ))}
          {active ? (
            <HomeCard
              state="active"
              name={crawlTitle(active)}
              // Not `sendState`: that is still "waiting" for a start the server took until its record is pulled.
              line={
                active.startActionId !== null
                  ? 'Waiting to send'
                  : crew === undefined
                    ? ''
                    : crew === null
                      ? 'No stops yet'
                      : // With no connection the line says how old it is: "..., as of 22:40".
                        offline
                        ? `${crew.line}, ${crew.detail}`
                        : crew.line
              }
              onBack={() =>
                router.push({ pathname: '/crawl/[crawlId]/map', params: { crawlId: active.id } })
              }
            />
          ) : asked && askedCard && asked.status === 'waiting' ? (
            <HomeCard
              state="waiting"
              {...askedCard}
              line={waitingLine(asked)}
              onOpen={() => router.push('/join/waiting')}
              onCancel={() =>
                void onRequest(
                  async () => cancelLine(await cancelJoinRequest(appData, asked.id), 'cancel'),
                  'Could not cancel the request',
                )
              }
            />
          ) : asked && askedCard ? (
            <HomeCard
              state="declined"
              {...askedCard}
              onAskAgain={() =>
                void onRequest(
                  async () => askLine(await askToJoin(appData, database, asked.code)),
                  'Could not ask to join',
                )
              }
              onClose={() =>
                void onRequest(
                  async () => cancelLine(await cancelJoinRequest(appData, asked.id), 'close'),
                  'Could not close it',
                )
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
            onOpenPast={(crawlId) =>
              router.push({ pathname: '/crawl/[crawlId]/past', params: { crawlId } })
            }
          />
        </>
      )}
    </ScrollView>
  );
}
