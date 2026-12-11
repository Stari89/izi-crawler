import { useCrawl } from '@/components/crawl-tabs/crawl-context';
import { MapTab } from '@/components/crawl-tabs/MapTab';

export default function MapScreen() {
  return <MapTab crawl={useCrawl()} mode="observer" />;
}
