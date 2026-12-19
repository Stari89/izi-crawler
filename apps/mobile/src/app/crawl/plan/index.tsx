import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Button, Pressable, ScrollView, StyleSheet, TextInput } from 'react-native';

import { findRoute, PLANNED_CRAWL_ID } from '@/sample';
import { GradientText } from '@/components/ui/gradient-text';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

export default function PlanScreen() {
  const { routeId } = useLocalSearchParams<{ routeId?: string }>();
  const route = findRoute(routeId);
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: 'Plan a crawl' }} />
      <Text style={styles.label}>Name</Text>
      <TextInput
        placeholderTextColor={colors.mutedForeground}
        placeholder="Name"
        style={styles.input}
      />
      <Text style={styles.label}>When</Text>
      <TextInput
        placeholderTextColor={colors.mutedForeground}
        placeholder="Date"
        style={styles.input}
      />
      <TextInput
        placeholderTextColor={colors.mutedForeground}
        placeholder="Time"
        style={styles.input}
      />
      <Text style={styles.label}>Route</Text>
      {route && (
        <>
          <Text>{route.name}</Text>
          <Text>{`${route.stops.length} stops`}</Text>
        </>
      )}
      <Button
        title="Choose a saved route"
        onPress={() => router.push('/crawl/plan/choose-route')}
      />
      <Button title="Build one here" onPress={() => router.push('/pick-place')} />
      <Pressable
        accessibilityRole="link"
        accessibilityLabel="No route"
        onPress={() => router.setParams({ routeId: '' })}
      >
        <GradientText style={styles.link}>No route</GradientText>
      </Pressable>
      <Button
        title="Save"
        onPress={() =>
          router.replace({
            pathname: '/crawl/[crawlId]/planned',
            params: { crawlId: PLANNED_CRAWL_ID },
          })
        }
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  label: { fontFamily: fonts.bodySemibold },
  input: { color: colors.foreground, borderWidth: 1, borderColor: colors.border, padding: 8 },
  link: { fontFamily: fonts.bodySemibold, fontSize: 14 },
});
