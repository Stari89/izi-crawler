import { useLocalSearchParams } from 'expo-router';

import { ChatTab } from '@/components/crawl-tabs/ChatTab';
import { findCrawl } from '@/sample';

export default function ChatScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  return crawl ? <ChatTab crawl={crawl} mode="observer" /> : null;
}
