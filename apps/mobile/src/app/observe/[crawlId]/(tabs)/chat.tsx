import { useCrawl } from '@/components/crawl-tabs/crawl-context';
import { ChatTab } from '@/components/crawl-tabs/ChatTab';

export default function ChatScreen() {
  return <ChatTab crawl={useCrawl()} mode="observer" />;
}
