import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { MapPlaceholder } from '@/components/MapPlaceholder';
import { NotFound } from '@/components/NotFound';
import { findCrawl } from '@/sample';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

export default function SosRespondScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  const [onMyWay, setOnMyWay] = useState(false);
  if (!crawl) return <NotFound what="Crawl" />;
  // Sample: the third member sent the SOS and the second one is already on the way.
  const sender = crawl.members[2];
  const responder = crawl.members[1];
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: 'SOS' }} />
      <View style={styles.banner}>
        <Text style={styles.bannerText}>{`${sender?.name} needs help`}</Text>
      </View>
      <Text>{crawl.sos?.sentLine}</Text>
      <MapPlaceholder label="Map: the sender's live location and me" />
      <Text style={styles.label}>On their way</Text>
      {responder && <Text style={styles.row}>{responder.name}</Text>}
      {onMyWay ? (
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            router.dismissTo({ pathname: '/crawl/[crawlId]/map', params: { crawlId: crawl.id } })
          }
          style={styles.button}
        >
          <Text>Mark as resolved</Text>
        </Pressable>
      ) : (
        <Pressable
          accessibilityRole="button"
          onPress={() => setOnMyWay(true)}
          style={styles.button}
        >
          <Text>On my way</Text>
        </Pressable>
      )}
      <Pressable accessibilityRole="button" onPress={() => {}} style={styles.button}>
        <Text>Open in maps</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  banner: { backgroundColor: colors.sos, padding: 12 },
  bannerText: { color: colors.white, fontFamily: fonts.bodyBold },
  label: { fontFamily: fonts.bodySemibold },
  row: { borderWidth: 1, borderColor: colors.border, padding: 12 },
  button: { borderWidth: 1, borderColor: colors.border, padding: 16, alignItems: 'center' },
});
