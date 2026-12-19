import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { MapPlaceholder } from '@/components/MapPlaceholder';
import { NotFound } from '@/components/NotFound';
import { ACTIVE_CRAWL_ID, findCrawl } from '@/sample';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

export default function PlannedCrawlScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  if (!crawl) return <NotFound what="Crawl" />;
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: crawl.name }} />
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            router.push({ pathname: '/crawl/[crawlId]/invite', params: { crawlId: crawl.id } })
          }
        >
          <Text style={styles.link}>Invite</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            router.push({
              pathname: '/crawl/[crawlId]/planned/settings',
              params: { crawlId: crawl.id },
            })
          }
        >
          <Text style={styles.link}>Settings</Text>
        </Pressable>
      </View>
      <Text>{crawl.nextLine}</Text>
      <MapPlaceholder label="Map of the route" />
      {crawl.routeFrom && <Text style={styles.label}>{`Route · from "${crawl.routeFrom}"`}</Text>}
      {crawl.stops.map((stop, index) => (
        <View key={stop.id} style={styles.row}>
          <Text>{`${index + 1}. ${stop.name}`}</Text>
        </View>
      ))}
      <Pressable
        accessibilityRole="button"
        onPress={() =>
          router.push({
            pathname: '/crawl/[crawlId]/location',
            params: { crawlId: ACTIVE_CRAWL_ID },
          })
        }
        style={styles.button}
      >
        <Text>Start the crawl</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 16 },
  link: { textDecorationLine: 'underline' },
  label: { fontFamily: fonts.bodySemibold },
  row: { borderWidth: 1, borderColor: colors.border, padding: 12 },
  button: { borderWidth: 1, borderColor: colors.border, padding: 16, alignItems: 'center' },
});
