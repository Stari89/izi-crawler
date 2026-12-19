import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import type { Crawl, Stop } from '@/sample';

import { openStop } from './stop-link';
import { GradientText } from '@/components/ui/gradient-text';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

type Props = { crawl: Crawl; mode: 'member' | 'observer' };

function stopLine(stop: Stop): string {
  if (stop.state === 'visited') {
    return [stop.arrivedAt, stop.duration, photos(stop)].filter(Boolean).join(' · ');
  }
  if (stop.state === 'current') return `here now · since ${stop.arrivedAt}`;
  return stop.distance ?? '';
}

function photos(stop: Stop): string | undefined {
  if (!stop.photoCount) return undefined;
  return `${stop.photoCount} ${stop.photoCount === 1 ? 'photo' : 'photos'}`;
}

export function StopsTab({ crawl, mode }: Props) {
  const reached = crawl.stops.filter((stop) => stop.state !== 'ahead').length;
  const nextId = crawl.stops.find((stop) => stop.state === 'ahead')?.id;
  const member = mode === 'member';
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.heading}>{`Stops · ${reached} of ${crawl.stops.length}`}</Text>
      {crawl.stops.map((stop, index) => (
        <View key={stop.id} style={[styles.row, stop.state === 'current' && styles.current]}>
          <Pressable
            accessibilityRole="button"
            disabled={stop.state === 'ahead'}
            onPress={() => openStop(mode, crawl.id, stop.id)}
            style={styles.rowText}
          >
            <Text>{`${stop.state === 'visited' ? '✓ ' : ''}${index + 1}. ${stop.name}`}</Text>
            <Text>{stopLine(stop)}</Text>
          </Pressable>
          {stop.state === 'ahead' && (
            <Pressable accessibilityRole="link" accessibilityLabel="Directions" onPress={() => {}}>
              <GradientText style={styles.link}>Directions</GradientText>
            </Pressable>
          )}
          {member && stop.id === nextId && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Check in at ${stop.name}`}
              // One tap that changes data (it moves the crew): it does nothing in the skeleton.
              onPress={() => {}}
              style={styles.button}
            >
              <Text>Check in</Text>
            </Pressable>
          )}
        </View>
      ))}
      {member && (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push({ pathname: '/pick-place', params: { crawlId: crawl.id } })}
          style={styles.button}
        >
          <Text>Add a stop</Text>
        </Pressable>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 8 },
  heading: { fontFamily: fonts.bodySemibold },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
  },
  current: { borderWidth: 2, borderColor: colors.orange },
  rowText: { flex: 1, gap: 2 },
  link: { fontFamily: fonts.bodySemibold, fontSize: 14 },
  button: { borderWidth: 1, borderColor: colors.border, padding: 8, alignSelf: 'flex-start' },
});
