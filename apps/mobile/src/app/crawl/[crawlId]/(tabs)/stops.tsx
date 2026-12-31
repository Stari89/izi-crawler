import { useSampleCrawl } from '@/components/crawl-tabs/crawl-context';
import { StopsTab } from '@/components/crawl-tabs/StopsTab';
import { RealStopsTab } from '@/components/real-crawl/RealCrawlTabs';

// A sample crawl is drawn by the sample's tab, a crawl from the database by its own.
export default function StopsScreen() {
  const sample = useSampleCrawl();
  return sample ? <StopsTab crawl={sample} mode="member" /> : <RealStopsTab />;
}
