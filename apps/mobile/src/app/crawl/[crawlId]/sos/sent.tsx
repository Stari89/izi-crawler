import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';

import { MapPlaceholder } from '@/components/MapPlaceholder';
import { NotFound } from '@/components/NotFound';
import { findCrawl } from '@/sample';

export default function SosSentScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  if (!crawl) return <NotFound what="Crawl" />;
  // Sample: the first member after the user has already responded.
  const responder = crawl.members[1];
  const waiting = crawl.members.length - 2;
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: 'SOS sent', headerBackVisible: false }} />
      <MapPlaceholder label="Map: me and the members who share location" />
      <Text style={styles.label}>On their way</Text>
      {responder && (
        <Text style={styles.row}>{`${responder.name} · ${crawl.sos?.responderLine}`}</Text>
      )}
      <Text style={styles.row}>{`Waiting for the others (${waiting})…`}</Text>
      <Pressable
        accessibilityRole="link"
        onPress={() =>
          router.push({ pathname: '/crawl/[crawlId]/sos/respond', params: { crawlId: crawl.id } })
        }
      >
        <Text style={styles.link}>See what the others get</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={() =>
          router.dismissTo({ pathname: '/crawl/[crawlId]/map', params: { crawlId: crawl.id } })
        }
        style={styles.button}
      >
        <Text>I'm fine, end SOS</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => {}} style={styles.button}>
        <Text>Call 112</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  label: { fontWeight: '600' },
  row: { borderWidth: 1, padding: 12 },
  link: { textDecorationLine: 'underline' },
  button: { borderWidth: 1, padding: 16, alignItems: 'center' },
});
