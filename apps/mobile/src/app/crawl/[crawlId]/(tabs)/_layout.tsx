import { router, Tabs, useLocalSearchParams } from 'expo-router';
import { ListOrdered, Map, MapPinCheck, MessageCircle, Users } from 'lucide-react-native';

import { CrawlProvider } from '@/components/crawl-tabs/crawl-context';
import { CrawlTitleRow } from '@/components/CrawlTitleRow';
import { NotFound } from '@/components/NotFound';
import { RouterTabBar } from '@/components/RouterTabBar';
import { findCrawl } from '@/sample';
import { colors } from '@/theme/tokens';

const icons = { map: Map, stops: ListOrdered, chat: MessageCircle, crew: Users };

export default function CrawlTabsLayout() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  if (!crawl) return <NotFound what="Crawl" />;
  return (
    <CrawlProvider crawl={crawl}>
      <Tabs
        screenOptions={{
          header: () => <CrawlTitleRow crawl={crawl} mode="member" />,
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
              onPress: () =>
                router.push({
                  pathname: '/crawl/[crawlId]/check-in',
                  params: { crawlId: crawl.id },
                }),
            }}
          />
        )}
      >
        <Tabs.Screen name="map" options={{ title: 'Map' }} />
        <Tabs.Screen name="stops" options={{ title: 'Stops' }} />
        <Tabs.Screen name="chat" options={{ title: 'Chat' }} />
        <Tabs.Screen name="crew" options={{ title: 'Crew' }} />
      </Tabs>
    </CrawlProvider>
  );
}
