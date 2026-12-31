import { useSampleCrawl } from '@/components/crawl-tabs/crawl-context';
import { CrewTab } from '@/components/crawl-tabs/CrewTab';
import { RealCrewTab } from '@/components/real-crawl/RealCrawlTabs';

// A sample crawl is drawn by the sample's tab, a crawl from the database by its own.
export default function CrewScreen() {
  const sample = useSampleCrawl();
  return sample ? <CrewTab crawl={sample} mode="member" /> : <RealCrewTab />;
}
