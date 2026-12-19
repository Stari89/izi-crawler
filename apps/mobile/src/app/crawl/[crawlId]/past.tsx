import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Pressable, ScrollView, StyleSheet } from 'react-native';

import { MapPlaceholder } from '@/components/MapPlaceholder';
import { NotFound } from '@/components/NotFound';
import { findCrawl } from '@/sample';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

export default function PastCrawlScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  if (!crawl) return <NotFound what="Crawl" />;
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: crawl.name }} />
      <Text>{crawl.nextLine}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={() =>
          router.push({ pathname: '/crawl/[crawlId]/montage', params: { crawlId: crawl.id } })
        }
        style={styles.button}
      >
        <Text>Watch the montage</Text>
      </Pressable>
      <MapPlaceholder label="Map of the stops" />
      <Text style={styles.label}>Stops</Text>
      {crawl.stops.map((stop, index) => (
        <Pressable
          key={stop.id}
          accessibilityRole="button"
          onPress={() =>
            router.push({
              pathname: '/crawl/[crawlId]/stop/[stopId]',
              params: { crawlId: crawl.id, stopId: stop.id },
            })
          }
          style={styles.row}
        >
          <Text>{`${index + 1}. ${stop.name}`}</Text>
          <Text>
            {[
              stop.arrivedAt,
              stop.duration,
              stop.photoCount
                ? `${stop.photoCount} ${stop.photoCount === 1 ? 'photo' : 'photos'}`
                : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  label: { fontFamily: fonts.bodySemibold },
  button: { borderWidth: 1, borderColor: colors.border, padding: 16, alignItems: 'center' },
  row: { borderWidth: 1, borderColor: colors.border, padding: 12, gap: 2 },
});
