import {
  type Href,
  Redirect,
  router,
  Tabs,
  useGlobalSearchParams,
  useLocalSearchParams,
} from 'expo-router';
import { ListOrdered, Map, MapPinCheck, MessageCircle, Users } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { CrawlProvider } from '@/components/crawl-tabs/crawl-context';
import { CrawlTitleRow } from '@/components/CrawlTitleRow';
import { NotFound } from '@/components/NotFound';
import {
  RealCrawlProvider,
  RequestsToAnswerProvider,
  StopsOfRealCrawlProvider,
} from '@/components/real-crawl/real-crawl-context';
import { useCrawlHref, useEndedExit } from '@/components/real-crawl/use-ended-exit';
import { RouterTabBar } from '@/components/RouterTabBar';
import { crawlTitle, isIn, useCrawl } from '@/data/crawls';
import { useLivePull } from '@/data/sync/use-live-pull';
import { type Crawl as SampleCrawl, findCrawl } from '@/sample';
import { colors } from '@/theme/tokens';

const icons = { map: Map, stops: ListOrdered, chat: MessageCircle, crew: Users };

const tabScreens = [
  <Tabs.Screen key="map" name="map" options={{ title: 'Map' }} />,
  <Tabs.Screen key="stops" name="stops" options={{ title: 'Stops' }} />,
  <Tabs.Screen key="chat" name="chat" options={{ title: 'Chat' }} />,
  <Tabs.Screen key="crew" name="crew" options={{ title: 'Crew' }} />,
];

// Sample crawls and crawls from the device's database are told apart here, by the ID: a sample
// ID is drawn by the sample screens, any other by the screens that read the database. Each
// feature moves its part of the sample screens over; when the last has moved, the sample goes.
export default function CrawlTabsLayout() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const sample = findCrawl(crawlId);
  return sample ? <SampleCrawlTabs crawl={sample} /> : <RealCrawlTabs crawlId={crawlId} />;
}

function SampleCrawlTabs({ crawl }: { crawl: SampleCrawl }) {
  const params = { crawlId: crawl.id };
  return (
    <CrawlProvider crawl={crawl}>
      <Tabs
        screenOptions={{
          header: () => (
            <CrawlTitleRow
              name={crawl.name}
              mode="member"
              onSos={() => router.push({ pathname: '/crawl/[crawlId]/sos', params })}
            />
          ),
          sceneStyle: { backgroundColor: colors.background },
        }}
        tabBar={(props) => (
          <RouterTabBar
            {...props}
            icons={icons}
            badges={{ chat: crawl.unreadCount ?? 0 }}
            center={{
              label: 'Check in',
              icon: MapPinCheck,
              onPress: () => router.push({ pathname: '/crawl/[crawlId]/check-in', params }),
            }}
          />
        )}
      >
        {tabScreens}
      </Tabs>
    </CrawlProvider>
  );
}

// Only what is true of the crawl: no SOS pill until it is built.
function RealCrawlTabs({ crawlId }: { crawlId: string }) {
  const data = useCrawl(crawlId);
  const endedExit = useEndedExit(data === null ? null : data?.crawl);
  const pastHref = useCrawlHref(crawlId, 'past');
  // A fixture is chosen by the address alone: the screen "Check in" opens has to name it again.
  const params = useGlobalSearchParams<{ fixture?: string }>();
  const fixture = typeof params.fixture === 'string' ? params.fixture : undefined;
  // What the others change (the name, who is in it, its end, this person being removed) comes
  // within seconds while the crawl is open.
  useLivePull(data != null && isIn(data.crawl));
  // What the tabs were last drawn with. While the database changes for another (a fixture a
  // later address names) the crawl is not known for a moment. The tabs stay mounted through
  // it, under a blank cover: a navigator that is unmounted and mounted again starts from its
  // first tab with no parameters, and the address's `fixture` would be lost with them.
  const [drawn, setDrawn] = useState<NonNullable<typeof data> | null>(null);
  // Where the screen is leaving to, kept as it was when that was decided. When the tabs give
  // way to the redirect their navigator is unmounted, the address loses its `fixture` for a
  // moment, and a redirect that followed it would lead to the device's own database.
  const [leavingTo, setLeavingTo] = useState<Href | null>(null);
  const blank = <View style={{ flex: 1, backgroundColor: colors.background }} />;
  // A crawl that had ended, or that the person had left, has no tabs when it is opened: it goes
  // to its Past crawl.
  if (leavingTo === null && endedExit === 'past') setLeavingTo(pastHref);
  if (leavingTo !== null) return <Redirect href={leavingTo} />;
  const isLive = data != null && isIn(data.crawl) && endedExit === 'none';
  if (isLive && drawn !== data) setDrawn(data);
  if (data === undefined && drawn === null) return blank;
  if (data !== undefined && !isLive) {
    // The crawl closed while its tabs were open (it ended, the person left it or was removed
    // from it): they are leaving for Crawls. Beneath another screen they wait, blank.
    if (endedExit === 'blank') return blank;
    // A crawl whose start the server refused is not one the person is in: Home has its row.
    if (data === null || data.crawl.sendState === 'refused') return <NotFound what="Crawl" />;
    // Opened when it was over already, it left for its Past crawl above.
    return blank;
  }
  const shown = data ?? drawn!;
  const name = crawlTitle(shown.crawl);
  return (
    <View style={{ flex: 1 }}>
      <RealCrawlProvider value={shown}>
        <StopsOfRealCrawlProvider crawlId={crawlId}>
          <RequestsToAnswerProvider crawlId={crawlId}>
            {(requests) => (
              <Tabs
                screenOptions={{
                  header: () => <CrawlTitleRow name={name} mode="member" />,
                  sceneStyle: { backgroundColor: colors.background },
                }}
                tabBar={(props) => (
                  <RouterTabBar
                    {...props}
                    icons={icons}
                    // How many wait for this person's answer: nothing else tells someone on
                    // another tab that a request came.
                    badges={{ crew: requests.waiting.length }}
                    badgeWords={{ crew: 'waiting to join' }}
                    center={{
                      label: 'Check in',
                      icon: MapPinCheck,
                      onPress: () =>
                        router.push({
                          pathname: '/crawl/[crawlId]/check-in',
                          params: { crawlId, ...(fixture === undefined ? {} : { fixture }) },
                        }),
                    }}
                  />
                )}
              >
                {tabScreens}
              </Tabs>
            )}
          </RequestsToAnswerProvider>
        </StopsOfRealCrawlProvider>
      </RealCrawlProvider>
      {data === undefined && (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.background }]} />
      )}
    </View>
  );
}
