import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Button, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { NotFound } from '@/components/NotFound';
import { findCrawl } from '@/sample';

export default function LocationScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  if (!crawl) return <NotFound what="Crawl" />;
  const observersSeeLocations = crawl.observerKinds.some(
    (kind) => kind.label === 'Live locations' && kind.on,
  );
  // Leave Home behind the crawl and nothing else, whatever came before (the entry
  // screens, or the plus sheet).
  const open = () => {
    if (router.canDismiss()) router.dismissAll();
    router.replace('/crawls');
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
        <Switch value={false} onValueChange={() => {}} />
      </View>
      <Text>
        {observersSeeLocations
          ? 'Observers can see locations.'
          : "Observers can't see locations right now."}
      </Text>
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
  title: { fontSize: 22, fontWeight: '600' },
  label: { fontWeight: '600' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
