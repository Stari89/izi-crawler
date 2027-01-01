import { useLocalSearchParams } from 'expo-router';

import { RealMemberSheet } from '@/components/real-crawl/RealMemberSheet';

// A member's sheet, opened from the Crew tab of a crawl from the device's database. The sample
// crawls have none: their ID is no crawl of the database, and the sheet says so.
export default function MemberScreen() {
  const { crawlId, personId } = useLocalSearchParams<{ crawlId: string; personId: string }>();
  return <RealMemberSheet crawlId={crawlId} personId={personId} />;
}
