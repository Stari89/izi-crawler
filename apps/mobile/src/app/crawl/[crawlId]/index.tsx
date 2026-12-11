import { Redirect, useLocalSearchParams } from 'expo-router';

export default function CrawlIndex() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  return <Redirect href={{ pathname: '/crawl/[crawlId]/map', params: { crawlId } }} />;
}
