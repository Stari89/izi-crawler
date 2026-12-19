import { Pressable, StyleSheet, View } from 'react-native';

import type { Stop } from '@/sample';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

const MAX_PHOTOS_SHOWN = 6;

// One visit by the crawl to a venue. Only the member who checked in and the admin can change it.
export function StopDetails({ stop, canChange }: { stop: Stop; canChange: boolean }) {
  const photos = Math.min(stop.photoCount ?? 0, MAX_PHOTOS_SHOWN);
  return (
    <View style={styles.container}>
      <Text>
        {stop.arrivedAt
          ? `Arrived ${stop.arrivedAt}${stop.duration ? ` · ${stop.duration}` : ''}`
          : 'Not visited yet'}
      </Text>
      <Text style={styles.label}>Checked in</Text>
      <Text>{stop.checkedInBy?.join(', ') ?? 'Nobody yet'}</Text>
      {canChange && (
        <View style={styles.row}>
          <Pressable accessibilityRole="button" onPress={() => {}} style={styles.button}>
            <Text>Change venue</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => {}} style={styles.button}>
            <Text>Undo check-in</Text>
          </Pressable>
        </View>
      )}
      <Text style={styles.label}>Photos</Text>
      {photos === 0 ? (
        <Text>No photos</Text>
      ) : (
        <View style={styles.row}>
          {Array.from({ length: photos }, (_, index) => (
            <View key={index} style={styles.photo}>
              <Text>photo</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 8 },
  label: { fontFamily: fonts.bodySemibold, marginTop: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { borderWidth: 1, borderColor: colors.border, padding: 8 },
  photo: {
    width: 80,
    height: 80,
    borderWidth: 1,
    borderColor: colors.border,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
