import { Redirect, router, Tabs, useLocalSearchParams } from 'expo-router';
import { ListOrdered, Map, MapPinCheck, MessageCircle, Users } from 'lucide-react-native';
import { View } from 'react-native';

import { CrawlProvider } from '@/components/crawl-tabs/crawl-context';
import { CrawlTitleRow } from '@/components/CrawlTitleRow';
import { NotFound } from '@/components/NotFound';
import { RealCrawlProvider } from '@/components/real-crawl/real-crawl-context';
import { useCrawlHref, useEndedExit } from '@/components/real-crawl/use-ended-exit';
import { RouterTabBar } from '@/components/RouterTabBar';
import { crawlTitle, useCrawl } from '@/data/crawls';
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

// Only what is true of the crawl: no SOS pill and no "Check in" until those are built.
function RealCrawlTabs({ crawlId }: { crawlId: string }) {
  const data = useCrawl(crawlId);
  const endedExit = useEndedExit(data?.crawl);
  const pastHref = useCrawlHref(crawlId, 'past');
  const blank = <View style={{ flex: 1, backgroundColor: colors.background }} />;
  if (data === undefined) return blank;
  // A crawl whose start the server refused is not one the person is in: Home has its row.
  if (data === null || data.crawl.sendState === 'refused') return <NotFound what="Crawl" />;
  // An ended crawl has no tabs. Ended while they were open: they are leaving for Crawls. Opened
  // when it had ended already: its Past crawl.
  if (endedExit === 'blank') return blank;
  if (endedExit === 'past') return <Redirect href={pastHref} />;
  const name = crawlTitle(data.crawl);
  return (
    <RealCrawlProvider value={data}>
      <Tabs
        screenOptions={{
          header: () => <CrawlTitleRow name={name} mode="member" />,
          sceneStyle: { backgroundColor: colors.background },
        }}
        tabBar={(props) => <RouterTabBar {...props} icons={icons} />}
      >
        {tabScreens}
      </Tabs>
    </RealCrawlProvider>
  );
}
