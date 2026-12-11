import { useLocalSearchParams } from 'expo-router';

import { CrewTab } from '@/components/crawl-tabs/CrewTab';
import { findCrawl } from '@/sample';

export default function CrewScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  return crawl ? <CrewTab crawl={crawl} mode="observer" /> : null;
}
