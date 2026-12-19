import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { MapPlaceholder } from '@/components/MapPlaceholder';
import { NotFound } from '@/components/NotFound';
import { findRoute } from '@/sample';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

function Action({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.button}>
      <Text>{label}</Text>
    </Pressable>
  );
}

// The editable variant. The stop buttons do nothing: the skeleton keeps no state.
export default function RouteScreen() {
  const { routeId } = useLocalSearchParams<{ routeId: string }>();
  const route = findRoute(routeId);
  if (!route) return <NotFound what="Route" />;
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: route.name }} />
      <TextInput
        placeholderTextColor={colors.mutedForeground}
        defaultValue={route.name}
        accessibilityLabel="Route name"
        style={styles.input}
      />
      <MapPlaceholder label="Map of the route" />
      <Text style={styles.label}>Stops</Text>
      {route.stops.map((stop, index) => (
        <View key={stop.id} style={styles.row}>
          <Text style={styles.flex}>{`${index + 1}. ${stop.name}`}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Move up" onPress={() => {}}>
            <Text>Up</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Move down" onPress={() => {}}>
            <Text>Down</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Remove" onPress={() => {}}>
            <Text>Remove</Text>
          </Pressable>
        </View>
      ))}
      <Action
        label="Add a stop"
        onPress={() => router.push({ pathname: '/pick-place', params: { routeId: route.id } })}
      />
      <Action
        label="Share"
        onPress={() =>
          router.push({ pathname: '/route/[routeId]/share', params: { routeId: route.id } })
        }
      />
      <Action label="Delete" onPress={() => {}} />
      <Action
        label="Use for a crawl"
        onPress={() => router.push({ pathname: '/crawl/plan', params: { routeId: route.id } })}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  input: {
    color: colors.foreground,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 8,
    fontSize: 18,
  },
  label: { fontFamily: fonts.bodySemibold },
  row: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
  },
  flex: { flex: 1 },
  button: { borderWidth: 1, borderColor: colors.border, padding: 16, alignItems: 'center' },
});
