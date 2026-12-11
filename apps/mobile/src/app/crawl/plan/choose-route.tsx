import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { RoutesBrowser } from '@/components/RoutesBrowser';

// A modal over Plan. Picking a route dismisses back to the plan that opened it.
export default function ChooseRouteScreen() {
  return (
    <View style={styles.container}>
      <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.close}>
        <Text>Close</Text>
      </Pressable>
      <RoutesBrowser
        onPick={(route) =>
          router.dismissTo({ pathname: '/crawl/plan', params: { routeId: route.id } })
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  close: { padding: 16, alignSelf: 'flex-end' },
});
