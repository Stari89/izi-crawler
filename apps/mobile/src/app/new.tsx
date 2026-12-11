import { router } from 'expo-router';
import { Button, ScrollView, StyleSheet } from 'react-native';

// Each choice replaces the sheet. The crawl screens arrive in later tasks; until then
// every choice lands on Crawls.
export default function NewScreen() {
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Button title="Start a crawl" onPress={() => router.replace('/crawls')} />
      <Button title="Plan a crawl" onPress={() => router.replace('/crawls')} />
      <Button title="Join a crawl" onPress={() => router.replace('/crawls')} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 12 },
});
