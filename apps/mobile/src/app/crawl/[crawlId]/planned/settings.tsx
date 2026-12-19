import { Stack, useLocalSearchParams } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, TextInput } from 'react-native';

import { NotFound } from '@/components/NotFound';
import { findCrawl } from '@/sample';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

export default function PlannedSettingsScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  if (!crawl) return <NotFound what="Crawl" />;
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: 'Crawl settings' }} />
      <Text style={styles.label}>Date</Text>
      <TextInput
        placeholderTextColor={colors.mutedForeground}
        defaultValue={crawl.when}
        style={styles.input}
      />
      <Text style={styles.label}>Route</Text>
      <Text>{crawl.routeFrom ? `From "${crawl.routeFrom}"` : 'No route'}</Text>
      <Pressable accessibilityRole="button" onPress={() => {}} style={styles.button}>
        <Text>Save as a route</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => {}} style={styles.button}>
        <Text>Delete</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  label: { fontFamily: fonts.bodySemibold },
  input: { color: colors.foreground, borderWidth: 1, borderColor: colors.border, padding: 8 },
  button: { borderWidth: 1, borderColor: colors.border, padding: 16, alignItems: 'center' },
});
