import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { Crawl, Stop } from '@/sample';

import { openStop } from './stop-link';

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
            <Pressable accessibilityRole="button" onPress={() => {}}>
              <Text style={styles.link}>Directions</Text>
            </Pressable>
          )}
          {member && stop.id === nextId && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Check in at ${stop.name}`}
              onPress={() =>
                router.navigate({
                  pathname: '/crawl/[crawlId]/chat',
                  params: { crawlId: crawl.id },
                })
              }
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
  heading: { fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, padding: 12 },
  current: { borderWidth: 2 },
  rowText: { flex: 1, gap: 2 },
  link: { textDecorationLine: 'underline' },
  button: { borderWidth: 1, padding: 8, alignSelf: 'flex-start' },
});
