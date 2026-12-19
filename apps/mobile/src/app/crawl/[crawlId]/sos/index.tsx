import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Phone } from 'lucide-react-native';
import { View } from 'react-native';

import { FormScreen } from '@/components/FormScreen';
import { NotFound } from '@/components/NotFound';
import { SosHoldButton } from '@/components/SosHoldButton';
import { findCrawl, setSampleSos } from '@/sample';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { fonts } from '@/theme/tokens';

export default function SosScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  if (!crawl) return <NotFound what="Crawl" />;
  return (
    <FormScreen pinBottom>
      <Stack.Screen options={{ title: 'SOS' }} />
      <Text accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: 19 }}>
        Need your crew?
      </Text>
      <Text variant="muted" style={{ marginTop: -4 }}>
        Everyone on the crawl is notified and sees your location until this is resolved.
      </Text>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 250 }}>
        <SosHoldButton
          onSend={() => {
            setSampleSos({ kind: 'mine', crawlId: crawl.id });
            router.replace({
              pathname: '/crawl/[crawlId]/sos/sent',
              params: { crawlId: crawl.id },
            });
          }}
        />
      </View>
      <Text variant="muted" style={{ textAlign: 'center' }}>
        For a real emergency, call. The app does not replace 112.
      </Text>
      <Button label="Call 112" icon={Phone} variant="outline" onPress={() => {}} />
    </FormScreen>
  );
}
