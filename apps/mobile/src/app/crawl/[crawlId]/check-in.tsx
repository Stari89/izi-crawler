import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet } from 'react-native';

import { NotFound } from '@/components/NotFound';
import { findCrawl, nearbyVenues } from '@/sample';
import { GradientText } from '@/components/ui/gradient-text';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

export default function CheckInScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  const [selected, setSelected] = useState(nearbyVenues[0]?.id);
  if (!crawl) return <NotFound what="Crawl" />;
  const current = crawl.stops.find((stop) => stop.state === 'current')?.name;
  const next = crawl.stops.find((stop) => stop.state === 'ahead')?.name;
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: 'Check in' }} />
      <Text style={styles.heading}>Where is the crew?</Text>
      {nearbyVenues.map((venue) => {
        const note =
          venue.name === next
            ? ' · next on the route'
            : venue.name === current
              ? ' · current stop'
              : '';
        return (
          <Pressable
            key={venue.id}
            accessibilityRole="radio"
            accessibilityState={{ selected: selected === venue.id }}
            onPress={() => setSelected(venue.id)}
            style={[styles.row, selected === venue.id && styles.selected]}
          >
            <Text>{venue.name}</Text>
            <Text>{`${venue.distance} away${note}`}</Text>
          </Pressable>
        );
      })}
      <Pressable
        accessibilityRole="link"
        accessibilityLabel="Somewhere else"
        onPress={() => router.push({ pathname: '/pick-place', params: { crawlId: crawl.id } })}
      >
        <GradientText style={styles.link}>Somewhere else</GradientText>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.button}>
        <Text style={styles.buttonText}>Check in</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 8 },
  heading: { fontFamily: fonts.bodySemibold },
  row: { borderWidth: 1, borderColor: colors.border, padding: 12, gap: 2 },
  selected: { borderWidth: 3, borderColor: colors.orange },
  link: { fontFamily: fonts.bodySemibold, fontSize: 14, paddingVertical: 8 },
  button: {
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    alignItems: 'center',
    marginTop: 16,
  },
  buttonText: { fontFamily: fonts.bodyBold },
});
