import { router } from 'expo-router';
import { Pressable, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { RoutesBrowser } from '@/components/RoutesBrowser';
import { Text } from '@/components/ui/text';

// A modal over Plan. Picking a route dismisses back to the plan that opened it.
export default function ChooseRouteScreen() {
  return (
    <SafeAreaView edges={['top']} style={styles.container}>
      <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.close}>
        <Text>Close</Text>
      </Pressable>
      <RoutesBrowser
        onPick={(route) =>
          router.dismissTo({ pathname: '/crawl/plan', params: { routeId: route.id } })
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  close: { padding: 16, alignSelf: 'flex-end' },
});
