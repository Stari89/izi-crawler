import { useSampleCrawl } from '@/components/crawl-tabs/crawl-context';
import { ChatTab } from '@/components/crawl-tabs/ChatTab';
import { RealChatTab } from '@/components/real-crawl/RealCrawlTabs';

// A sample crawl is drawn by the sample's tab, a crawl from the database by its own.
export default function ChatScreen() {
  const sample = useSampleCrawl();
  return sample ? <ChatTab crawl={sample} mode="member" /> : <RealChatTab />;
}
