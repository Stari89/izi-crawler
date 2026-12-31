import { Redirect, router, Stack, useLocalSearchParams } from 'expo-router';
import { Play } from 'lucide-react-native';
import { View } from 'react-native';

import { FormScreen } from '@/components/FormScreen';
import { MapPlaceholder } from '@/components/MapPlaceholder';
import { NotFound } from '@/components/NotFound';
import { NumberedStops } from '@/components/NumberedStops';
import { useCrawl } from '@/data/crawls';
import { findCrawl } from '@/sample';
import { Button } from '@/components/ui/button';
import { GradientCard } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { fonts } from '@/theme/tokens';

// A crawl from the database. Its own Past crawl screen comes with "End the crawl" (feature 1,
// slice 6); until then an ended one leads to Crawls, which lists it.
function RealPastCrawl({ crawlId }: { crawlId: string }) {
  const data = useCrawl(crawlId);
  if (data === undefined) return null;
  if (data !== null && data.crawl.endedAt !== null) return <Redirect href="/crawls" />;
  return <NotFound what="Crawl" />;
}

export default function PastCrawlScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  if (!crawl) return <RealPastCrawl crawlId={crawlId} />;
  const hasStops = crawl.stops.length > 0;
  return (
    <FormScreen>
      <Stack.Screen options={{ title: crawl.name }} />
      <GradientCard>
        <View style={{ gap: 10 }}>
          <Text variant="label">Ended</Text>
          <Text style={{ fontFamily: fonts.display, fontSize: 17 }}>{crawl.nextLine}</Text>
          <Button
            label="Watch the montage"
            icon={Play}
            onPress={() =>
              router.push({ pathname: '/crawl/[crawlId]/montage', params: { crawlId: crawl.id } })
            }
          />
        </View>
      </GradientCard>
      <MapPlaceholder
        label="Map of the stops"
        height={140}
        routePins={hasStops ? crawl.stops.length : undefined}
      />
      {hasStops && (
        <>
          <Text variant="label">Stops</Text>
          <NumberedStops
            stops={crawl.stops.map((stop) => ({
              id: stop.id,
              name: stop.name,
              detail:
                [
                  stop.arrivedAt,
                  stop.duration,
                  stop.photoCount
                    ? `${stop.photoCount} ${stop.photoCount === 1 ? 'photo' : 'photos'}`
                    : '',
                ]
                  .filter(Boolean)
                  .join(' · ') || undefined,
            }))}
            onPress={(stopId) =>
              router.push({
                pathname: '/crawl/[crawlId]/stop/[stopId]',
                params: { crawlId: crawl.id, stopId },
              })
            }
          />
        </>
      )}
    </FormScreen>
  );
}
