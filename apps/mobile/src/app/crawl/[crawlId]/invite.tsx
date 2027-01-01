import { Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { QrPlaceholder } from '@/components/QrPlaceholder';
import { RealInvite } from '@/components/real-crawl/RealInvite';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { findCrawl } from '@/sample';
import { colors, fonts } from '@/theme/tokens';

export default function InviteScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const insets = useSafeAreaInsets();
  const crawl = findCrawl(crawlId);
  // Any ID that is not a sample's is a crawl from the device's database (see the tabs layout).
  if (!crawl) return <RealInvite crawlId={crawlId} />;
  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{
        paddingHorizontal: 18,
        paddingTop: 12,
        paddingBottom: 22 + insets.bottom,
        gap: 12,
      }}
    >
      <Stack.Screen options={{ title: 'Invite' }} />
      <Text variant="label">Join the crawl</Text>
      <Card>
        <QrPlaceholder />
        <Text
          selectable
          style={{
            fontFamily: fonts.label,
            fontSize: 26,
            letterSpacing: 6,
            textAlign: 'center',
            paddingLeft: 6,
            marginTop: 14,
            marginBottom: 14,
          }}
        >
          {crawl.joinCode}
        </Text>
        <Button label="Share join link" onPress={() => {}} />
      </Card>
      <Text variant="label" style={{ marginTop: 8 }}>
        Only follow along
      </Text>
      <Card>
        <Text variant="muted" style={{ fontSize: 12.5, marginBottom: 12 }}>
          {`Observers see: ${crawl.observerKinds
            .filter((kind) => kind.on)
            .map((kind) => kind.label.toLowerCase())
            .join(', ')}`}
        </Text>
        <Button variant="outline" label="Share observer link" onPress={() => {}} />
      </Card>
    </ScrollView>
  );
}
