import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { NotFound } from '@/components/NotFound';
import { findCrawl } from '@/sample';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { colors } from '@/theme/tokens';

export default function HeadingHomeScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  const [share, setShare] = useState(true);
  if (!crawl) return <NotFound what="Crawl" />;
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: 'Heading home' }} />
      <Text>
        The crew sees that you left for home. You stay in the crawl and can still read the chat.
      </Text>
      <View style={styles.row}>
        <View style={styles.flex}>
          <Text>Share my location on the way</Text>
          <Text>{'stops when you tap "Home safe"'}</Text>
        </View>
        <Switch
          accessibilityLabel="Share my location on the way"
          value={share}
          onValueChange={setShare}
        />
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={() =>
          router.dismissTo({ pathname: '/crawl/[crawlId]/crew', params: { crawlId: crawl.id } })
        }
        style={styles.button}
      >
        <Text>I'm heading home</Text>
      </Pressable>
      <Text>Afterwards, the button becomes "Home safe".</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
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
});
