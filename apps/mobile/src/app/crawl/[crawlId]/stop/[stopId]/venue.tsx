import { useLocalSearchParams } from 'expo-router';

import { NotFound } from '@/components/NotFound';
import { RealChangeVenue } from '@/components/real-crawl/RealStop';
import { findCrawl } from '@/sample';

// "Change venue" of a stop, for a crawl from the device's database. A sample crawl has no such
// screen: its Stop screen's button goes to the sample's place picker.
export default function ChangeVenueScreen() {
  const { crawlId, stopId } = useLocalSearchParams<{ crawlId: string; stopId: string }>();
  if (findCrawl(crawlId)) return <NotFound what="Stop" />;
  return <RealChangeVenue crawlId={crawlId} stopId={stopId} />;
}
