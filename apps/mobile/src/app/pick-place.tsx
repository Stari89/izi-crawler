import { router, Stack } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, TextInput } from 'react-native';

import { MapPlaceholder } from '@/components/MapPlaceholder';
import { nearbyVenues } from '@/sample';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

// Opened for a crawl (crawlId) or a route (routeId). It ignores both: choosing only goes back.
export default function PickPlaceScreen() {
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: 'Pick a place' }} />
      <TextInput
        placeholderTextColor={colors.mutedForeground}
        placeholder="Search venues"
        style={styles.input}
      />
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
      <TextInput
        placeholderTextColor={colors.mutedForeground}
        placeholder="Name of the place"
        style={styles.input}
      />
      <MapPlaceholder label="Small map: pin at my location" />
      <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.button}>
        <Text>Use this place</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  input: { color: colors.foreground, borderWidth: 1, borderColor: colors.border, padding: 8 },
  row: { borderWidth: 1, borderColor: colors.border, padding: 12, gap: 2 },
  label: { fontFamily: fonts.bodySemibold },
  button: { borderWidth: 1, borderColor: colors.border, padding: 16, alignItems: 'center' },
});
