import { useLocalSearchParams } from 'expo-router';

import { MapTab } from '@/components/crawl-tabs/MapTab';
import { findCrawl } from '@/sample';

export default function MapScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  return crawl ? <MapTab crawl={crawl} mode="observer" /> : null;
}
