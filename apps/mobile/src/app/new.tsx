import { router } from 'expo-router';
import { Button, ScrollView, StyleSheet } from 'react-native';

import { ACTIVE_CRAWL_ID } from '@/sample';

// Each choice replaces the sheet.
export default function NewScreen() {
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Button
        title="Start a crawl"
        onPress={() =>
          router.replace({
            pathname: '/crawl/[crawlId]/location',
            params: { crawlId: ACTIVE_CRAWL_ID },
          })
        }
      />
      <Button title="Plan a crawl" onPress={() => router.replace('/crawl/plan')} />
      <Button title="Join a crawl" onPress={() => router.replace('/join')} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 12 },
});
