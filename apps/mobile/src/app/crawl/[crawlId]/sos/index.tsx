import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Pressable, ScrollView, StyleSheet } from 'react-native';

import { NotFound } from '@/components/NotFound';
import { findCrawl } from '@/sample';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

export default function SosScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  if (!crawl) return <NotFound what="Crawl" />;
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: 'SOS' }} />
      <Text style={styles.title}>Need your crew?</Text>
      <Text>Everyone on the crawl is notified and sees your location until this is resolved.</Text>
      <Pressable
        accessibilityRole="button"
        delayLongPress={2000}
        onLongPress={() =>
          router.replace({ pathname: '/crawl/[crawlId]/sos/sent', params: { crawlId: crawl.id } })
        }
        style={[styles.button, styles.hold]}
      >
        <Text style={styles.holdText}>Hold to send SOS</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => {}} style={styles.button}>
        <Text>Call 112</Text>
      </Pressable>
      <Text>For a real emergency, call. The app does not replace 112.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 16 },
  title: { fontSize: 22, fontFamily: fonts.bodySemibold },
  button: { borderWidth: 1, borderColor: colors.border, padding: 16, alignItems: 'center' },
  hold: { backgroundColor: colors.sos, paddingVertical: 48 },
  holdText: { color: colors.white, fontFamily: fonts.bodyBold },
});
