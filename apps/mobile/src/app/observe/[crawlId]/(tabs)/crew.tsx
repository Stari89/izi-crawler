import { useCrawl } from '@/components/crawl-tabs/crawl-context';
import { CrewTab } from '@/components/crawl-tabs/CrewTab';

export default function CrewScreen() {
  return <CrewTab crawl={useCrawl()} mode="observer" />;
}
