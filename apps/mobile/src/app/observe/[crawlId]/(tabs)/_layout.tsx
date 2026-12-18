import { Tabs, useLocalSearchParams } from 'expo-router';

import { CrawlProvider } from '@/components/crawl-tabs/crawl-context';
import { CrawlTitleRow } from '@/components/CrawlTitleRow';
import { NotFound } from '@/components/NotFound';
import { findCrawl } from '@/sample';

export default function ObserveTabsLayout() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  if (!crawl) return <NotFound what="Crawl" backHref={null} />;
  return (
    <CrawlProvider crawl={crawl}>
      <Tabs screenOptions={{ header: () => <CrawlTitleRow crawl={crawl} mode="observer" /> }}>
        <Tabs.Screen name="map" options={{ title: 'Map' }} />
        <Tabs.Screen name="stops" options={{ title: 'Stops' }} />
        <Tabs.Screen
          name="chat"
          options={{ title: crawl.unreadCount ? `Chat • ${crawl.unreadCount}` : 'Chat' }}
        />
        <Tabs.Screen name="crew" options={{ title: 'Crew' }} />
      </Tabs>
    </CrawlProvider>
  );
}
