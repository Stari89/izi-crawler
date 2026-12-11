import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, TextInput } from 'react-native';

import { MapPlaceholder } from '@/components/MapPlaceholder';
import { nearbyVenues } from '@/sample';

// Opened for a crawl (crawlId) or a route (routeId). It ignores both: choosing only goes back.
export default function PickPlaceScreen() {
  useLocalSearchParams<{ crawlId?: string; routeId?: string }>();
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: 'Pick a place' }} />
      <TextInput placeholder="Search venues" style={styles.input} />
      {nearbyVenues.map((venue) => (
        <Pressable
          key={venue.id}
          accessibilityRole="button"
          onPress={() => router.back()}
          style={styles.row}
        >
          <Text>{venue.name}</Text>
          <Text>{`${venue.distance} away`}</Text>
        </Pressable>
      ))}
      <Text style={styles.label}>Not listed?</Text>
      <TextInput placeholder="Name of the place" style={styles.input} />
      <MapPlaceholder label="Small map: pin at my location" />
      <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.button}>
        <Text>Use this place</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  input: { borderWidth: 1, padding: 8 },
  row: { borderWidth: 1, padding: 12, gap: 2 },
  label: { fontWeight: '600' },
  button: { borderWidth: 1, padding: 16, alignItems: 'center' },
});
