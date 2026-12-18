import { Link, type Href } from 'expo-router';
import { StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

// backHref is where the link goes (it leaves nothing behind); null shows no link (the observer has nowhere to go back to).
export function NotFound({ what, backHref = '/crawls' }: { what: string; backHref?: Href | null }) {
  return (
    <SafeAreaView edges={['top']} style={styles.container}>
      <Text>{what} not found</Text>
      {backHref !== null && (
        <Link href={backHref} dismissTo>
          Back to Crawls
        </Link>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16, gap: 12, alignItems: 'flex-start' },
});
