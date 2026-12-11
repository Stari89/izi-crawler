import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { Crawl } from '@/sample';

type Props = { crawl: Crawl; mode: 'member' | 'observer' };

// Member: back to Crawls, the name and the SOS pill. Observer: the name and "observing".
export function CrawlTitleRow({ crawl, mode }: Props) {
  if (mode === 'observer') {
    return (
      <SafeAreaView edges={['top']}>
        <View style={styles.row}>
          <Text style={styles.name}>{crawl.name}</Text>
          <Text>observing</Text>
        </View>
      </SafeAreaView>
    );
  }
  return (
    <SafeAreaView edges={['top']}>
      <View style={styles.row}>
        <Pressable accessibilityRole="button" onPress={() => router.dismissTo('/crawls')}>
          <Text style={styles.name}>← {crawl.name}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="SOS"
          onPress={() =>
            router.push({ pathname: '/crawl/[crawlId]/sos', params: { crawlId: crawl.id } })
          }
          style={styles.sos}
        >
          <Text style={styles.sosText}>SOS</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  name: { fontSize: 18, fontWeight: '600' },
  sos: { backgroundColor: '#c00', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 4 },
  sosText: { color: '#fff', fontWeight: '700' },
});
