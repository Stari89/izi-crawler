import { useCrawl } from '@/components/crawl-tabs/crawl-context';
import { StopsTab } from '@/components/crawl-tabs/StopsTab';

export default function StopsScreen() {
  return <StopsTab crawl={useCrawl()} mode="observer" />;
}
