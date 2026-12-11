import { Link, type Href } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

// backHref is where the link goes; null shows no link (the observer has nowhere to go back to).
export function NotFound({ what, backHref = '/crawls' }: { what: string; backHref?: Href | null }) {
  return (
    <View style={styles.container}>
      <Text>{what} not found</Text>
      {backHref !== null && <Link href={backHref}>Back to Crawls</Link>}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16, gap: 12, alignItems: 'flex-start' },
});
