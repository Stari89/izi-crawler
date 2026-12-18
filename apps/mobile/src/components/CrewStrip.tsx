import { Pressable, StyleSheet, Text } from 'react-native';

import type { Crawl } from '@/sample';

// Where the crew is, for how long, and the next stop. Tapping it opens the Stops tab.
export function CrewStrip({ crawl, onPress }: { crawl: Crawl; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.strip}>
      <Text style={styles.line}>{crawl.crewLine}</Text>
      <Text>{crawl.nextLine}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  strip: { borderWidth: 1, padding: 12, gap: 2 },
  line: { fontWeight: '600' },
});
