import { useSampleCrawl } from '@/components/crawl-tabs/crawl-context';
import { MapTab } from '@/components/crawl-tabs/MapTab';
import { RealMapTab } from '@/components/real-crawl/RealCrawlTabs';

// A sample crawl is drawn by the sample's tab, a crawl from the database by its own.
export default function MapScreen() {
  const sample = useSampleCrawl();
  return sample ? <MapTab crawl={sample} mode="member" /> : <RealMapTab />;
}
