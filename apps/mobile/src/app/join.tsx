import { router, Stack } from 'expo-router';
import { Button, ScrollView, StyleSheet, Text, TextInput } from 'react-native';

import { MapPlaceholder } from '@/components/MapPlaceholder';
import { ACTIVE_CRAWL_ID, findCrawl } from '@/sample';

export default function JoinScreen() {
  const crawl = findCrawl(ACTIVE_CRAWL_ID)!;
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: 'Join a crawl' }} />
      <MapPlaceholder label="QR scanner" />
      <Text>or type the code</Text>
      <TextInput defaultValue={crawl.joinCode} autoCapitalize="characters" style={styles.field} />
      <Button
        title="Join"
        onPress={() =>
          router.push({ pathname: '/crawl/[crawlId]/who', params: { crawlId: crawl.id } })
        }
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  field: { borderWidth: 1, padding: 8, fontSize: 24, textAlign: 'center', letterSpacing: 4 },
});
