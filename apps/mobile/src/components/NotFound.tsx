import { Link } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

export function NotFound({ what }: { what: string }) {
  return (
    <View style={styles.container}>
      <Text>{what} not found</Text>
      <Link href="/crawls">Back to Crawls</Link>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16, gap: 12, alignItems: 'flex-start' },
});
