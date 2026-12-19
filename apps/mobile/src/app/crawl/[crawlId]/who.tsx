import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Button, Pressable, ScrollView, StyleSheet, TextInput } from 'react-native';

import { NotFound } from '@/components/NotFound';
import { findCrawl } from '@/sample';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

// The guest form. A signed-in user would see only a "Join" button.
export default function WhoScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  if (!crawl) return <NotFound what="Crawl" />;
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: 'Who are you?' }} />
      <Text style={styles.title}>{crawl.name}</Text>
      <Text>{`Started by ${crawl.admin} · ${crawl.members.length} members · ${crawl.status}`}</Text>
      <Text style={styles.label}>Your name</Text>
      <TextInput
        placeholderTextColor={colors.mutedForeground}
        placeholder="Name the crew will see"
        style={styles.field}
      />
      <Button
        title="Join as guest"
        onPress={() =>
          router.push({ pathname: '/crawl/[crawlId]/location', params: { crawlId: crawl.id } })
        }
      />
      <Pressable accessibilityRole="link" onPress={() => router.push('/sign-in')}>
        <Text style={styles.link}>Sign in instead</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  title: { fontSize: 22, fontFamily: fonts.bodySemibold },
  label: { fontFamily: fonts.bodySemibold },
  field: { color: colors.foreground, borderWidth: 1, borderColor: colors.border, padding: 8 },
  link: { textDecorationLine: 'underline' },
});
