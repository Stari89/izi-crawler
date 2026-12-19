import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Button, ScrollView, StyleSheet, Switch, View } from 'react-native';

import { NotFound } from '@/components/NotFound';
import { resetToHome } from '@/navigation/go-home';
import { findCrawl, observersLocationLine } from '@/sample';
import { Text } from '@/components/ui/text';
import { fonts } from '@/theme/tokens';

export default function LocationScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  const [sharing, setSharing] = useState(false);
  if (!crawl) return <NotFound what="Crawl" />;
  // Leave Home behind the crawl and nothing else, whatever came before (the entry
  // screens, or the plus sheet).
  const open = () => {
    resetToHome();
    router.push({ pathname: '/crawl/[crawlId]/map', params: { crawlId: crawl.id } });
  };
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: 'Before you go', headerBackVisible: false }} />
      <Text style={styles.title}>Let your crew find you</Text>
      <Text>
        Share your live location with the members of this crawl. You can turn it off at any time.
      </Text>
      <View style={styles.row}>
        <Text>Share my location</Text>
        <Switch accessibilityLabel="Share my location" value={sharing} onValueChange={setSharing} />
      </View>
      <Text>{observersLocationLine(crawl)}</Text>
      <Text style={styles.label}>SOS needs location access</Text>
      <Text>
        If you press SOS, your crew gets your location. The phone will now ask for permission.
      </Text>
      <Button title="Continue" onPress={open} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
  title: { fontSize: 22, fontFamily: fonts.bodySemibold },
  label: { fontFamily: fonts.bodySemibold },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
