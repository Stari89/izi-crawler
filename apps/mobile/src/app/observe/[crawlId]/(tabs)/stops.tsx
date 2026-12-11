import { useLocalSearchParams } from 'expo-router';

import { StopsTab } from '@/components/crawl-tabs/StopsTab';
import { findCrawl } from '@/sample';

export default function StopsScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  return crawl ? <StopsTab crawl={crawl} mode="observer" /> : null;
}
