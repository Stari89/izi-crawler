import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Pressable, ScrollView, StyleSheet } from 'react-native';

import { MapPlaceholder } from '@/components/MapPlaceholder';
import { NotFound } from '@/components/NotFound';
import { findCrawl } from '@/sample';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

export default function InviteScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  if (!crawl) return <NotFound what="Crawl" />;
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: 'Invite' }} />
      <Text style={styles.label}>Join the crawl</Text>
      <MapPlaceholder label="QR code" />
      <Text style={styles.code}>{crawl.joinCode}</Text>
      <Pressable accessibilityRole="button" onPress={() => {}} style={styles.button}>
        <Text>Share join link</Text>
      </Pressable>
      <Text style={styles.label}>Only follow along</Text>
      <Pressable accessibilityRole="button" onPress={() => {}} style={styles.button}>
        <Text>Share observer link</Text>
      </Pressable>
      <Text>
        {`Observers see: ${crawl.observerKinds
          .filter((kind) => kind.on)
          .map((kind) => kind.label.toLowerCase())
          .join(', ')}`}
      </Text>
      <Pressable accessibilityRole="button" onPress={() => router.back()}>
        <Text style={styles.link}>Close</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  label: { fontFamily: fonts.bodySemibold },
  code: { fontSize: 28, fontFamily: fonts.bodyBold, letterSpacing: 4, textAlign: 'center' },
  button: { borderWidth: 1, borderColor: colors.border, padding: 16, alignItems: 'center' },
  link: { textDecorationLine: 'underline' },
});
