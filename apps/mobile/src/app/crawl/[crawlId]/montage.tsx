import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { NotFound } from '@/components/NotFound';
import { findCrawl } from '@/sample';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

export default function MontageScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  const [index, setIndex] = useState(0);
  if (!crawl || crawl.montage.length === 0) return <NotFound what="Montage" />;
  const last = crawl.montage.length - 1;
  const card = crawl.montage[index]!;
  return (
    <SafeAreaView style={styles.screen}>
      <Stack.Screen options={{ headerShown: false }} />
      {/* The two halves sit under the content: tap right for the next card, left for the one before. */}
      <View style={styles.halves}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Previous card"
          onPress={() => setIndex((value) => Math.max(0, value - 1))}
          style={styles.half}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Next card"
          onPress={() => setIndex((value) => Math.min(last, value + 1))}
          style={styles.half}
        />
      </View>
      <View style={styles.content} pointerEvents="box-none">
        <View style={styles.segments} pointerEvents="none">
          {crawl.montage.map((item, position) => (
            <View key={item.id} style={[styles.segment, position <= index && styles.segmentDone]} />
          ))}
        </View>
        <View style={styles.top} pointerEvents="box-none">
          <Text style={styles.name}>{crawl.name}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={() =>
              router.dismissTo({ pathname: '/crawl/[crawlId]/past', params: { crawlId: crawl.id } })
            }
            style={styles.close}
          >
            <Text style={styles.name}>×</Text>
          </Pressable>
        </View>
        <View style={styles.card} pointerEvents="none">
          <Text style={styles.title}>{card.title}</Text>
          <Text>{card.body}</Text>
          {index < last && <Text>tap for the next card</Text>}
        </View>
        {index === last && (
          <View style={styles.actions} pointerEvents="box-none">
            <Pressable accessibilityRole="button" onPress={() => {}} style={styles.button}>
              <Text>Share the montage</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => setIndex(0)} style={styles.button}>
              <Text>Watch again</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => {}} style={styles.button}>
              <Text>Save the route</Text>
            </Pressable>
          </View>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  halves: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, flexDirection: 'row' },
  half: { flex: 1 },
  content: { flex: 1, padding: 16, gap: 12 },
  segments: { flexDirection: 'row', gap: 4 },
  segment: { flex: 1, height: 4, backgroundColor: colors.border },
  segmentDone: { backgroundColor: colors.foreground },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  name: { fontSize: 18, fontFamily: fonts.bodySemibold },
  close: { paddingHorizontal: 12 },
  card: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  title: { fontSize: 28, fontFamily: fonts.bodyBold, textAlign: 'center' },
  actions: { gap: 8 },
  button: { borderWidth: 1, borderColor: colors.border, padding: 16, alignItems: 'center' },
});
