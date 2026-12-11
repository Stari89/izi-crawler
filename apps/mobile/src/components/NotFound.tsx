import { Link, type Href } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

export function NotFound({ what }: { what: string }) {
  return (
    <View style={styles.container}>
      <Text>{what} not found</Text>
      {/* Task 3 adds the /crawls route and removes the cast. */}
      <Link href={'/crawls' as Href}>Back to Crawls</Link>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16, gap: 12, alignItems: 'flex-start' },
});
