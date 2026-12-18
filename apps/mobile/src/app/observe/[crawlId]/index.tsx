import { Redirect, useLocalSearchParams } from 'expo-router';

export default function ObserveIndex() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  return <Redirect href={{ pathname: '/observe/[crawlId]/map', params: { crawlId } }} />;
}
