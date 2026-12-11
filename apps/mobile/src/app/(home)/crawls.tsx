import { router } from 'expo-router';
import { Button, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ACTIVE_CRAWL_ID, crawls, findCrawl, PAST_CRAWL_ID, PLANNED_CRAWL_ID } from '@/sample';

const active = findCrawl(ACTIVE_CRAWL_ID);
const planned = crawls.filter((crawl) => crawl.id === PLANNED_CRAWL_ID);
const past = crawls.filter((crawl) => crawl.id === PAST_CRAWL_ID);

export default function CrawlsScreen() {
  return (
    <ScrollView contentContainerStyle={styles.container}>
      {active && (
        <View style={styles.card}>
          <Text>NOW</Text>
          <Text style={styles.title}>{active.name}</Text>
          <Text>{active.crewLine}</Text>
          <Button
            title="Back to crawl"
            onPress={() =>
              router.push({ pathname: '/crawl/[crawlId]/map', params: { crawlId: active.id } })
            }
          />
        </View>
      )}
      <Text style={styles.group}>Planned</Text>
      {planned.map((crawl) => (
        <Pressable
          key={crawl.id}
          onPress={() =>
            router.push({ pathname: '/crawl/[crawlId]/planned', params: { crawlId: crawl.id } })
          }
          style={styles.row}
        >
          <Text>{crawl.name}</Text>
          <Text>{crawl.nextLine}</Text>
        </Pressable>
      ))}
      <Text style={styles.group}>Past</Text>
      {past.map((crawl) => (
        <Pressable
          key={crawl.id}
          onPress={() =>
            router.push({ pathname: '/crawl/[crawlId]/past', params: { crawlId: crawl.id } })
          }
          style={styles.row}
        >
          <Text>{crawl.name}</Text>
          <Text>{crawl.nextLine}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 12 },
  card: { borderWidth: 1, padding: 16, gap: 8 },
  title: { fontSize: 22, fontWeight: '600' },
  group: { fontSize: 18, fontWeight: '600', marginTop: 12 },
  row: { borderWidth: 1, padding: 12, gap: 4 },
});
