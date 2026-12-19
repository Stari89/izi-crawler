import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { NotFound } from '@/components/NotFound';
import { resetToHome } from '@/navigation/go-home';
import { findCrawl } from '@/sample';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

function ToggleRow({ label, note, on }: { label: string; note?: string; on: boolean }) {
  const [value, setValue] = useState(on);
  return (
    <View style={styles.row}>
      <View style={styles.flex}>
        <Text>{label}</Text>
        {note && <Text>{note}</Text>}
      </View>
      <Switch accessibilityLabel={label} value={value} onValueChange={setValue} />
    </View>
  );
}

export default function SettingsScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  if (!crawl) return <NotFound what="Crawl" />;
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: 'Crawl settings' }} />
      <Text style={styles.label}>Name</Text>
      <TextInput
        placeholderTextColor={colors.mutedForeground}
        defaultValue={crawl.name}
        style={styles.input}
      />
      <Text style={styles.label}>Observers can see</Text>
      {crawl.observerKinds.map((kind) => (
        <ToggleRow key={kind.label} label={kind.label} on={kind.on} />
      ))}
      <Text style={styles.label}>Observers can do</Text>
      <ToggleRow label="Write in the chat" note={'needs "Chat" above'} on={false} />
      <Text style={styles.label}>Me</Text>
      <ToggleRow label="Mute notifications" on={false} />
      <Pressable accessibilityRole="button" onPress={() => {}} style={styles.button}>
        <Text>Save as a route</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={() => router.dismissTo('/crawls')}
        style={styles.button}
      >
        <Text>Leave the crawl</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          // The crawl is over: leave Crawls behind the montage and nothing of the crawl.
          resetToHome();
          router.push({ pathname: '/crawl/[crawlId]/montage', params: { crawlId: crawl.id } });
        }}
        style={styles.button}
      >
        <Text style={styles.danger}>End the crawl</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 8 },
  label: { fontFamily: fonts.bodySemibold, marginTop: 8 },
  input: { color: colors.foreground, borderWidth: 1, borderColor: colors.border, padding: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
  },
  flex: { flex: 1 },
  button: { borderWidth: 1, borderColor: colors.border, padding: 16, alignItems: 'center' },
  danger: { color: colors.pink, fontFamily: fonts.bodyBold },
});
