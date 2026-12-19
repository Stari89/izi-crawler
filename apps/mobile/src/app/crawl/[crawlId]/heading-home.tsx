import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { FormScreen } from '@/components/FormScreen';
import { NotFound } from '@/components/NotFound';
import { findCrawl } from '@/sample';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { fonts } from '@/theme/tokens';

export default function HeadingHomeScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  const [share, setShare] = useState(true);
  if (!crawl) return <NotFound what="Crawl" />;
  return (
    <FormScreen pinBottom>
      <Stack.Screen options={{ title: 'Heading home' }} />
      <Text variant="muted" style={{ fontSize: 14 }}>
        The crew sees that you left for home. You stay in the crawl and can still read the chat.
      </Text>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>
              Share my location on the way
            </Text>
            <Text variant="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
              {'Stops when you tap "Home safe".'}
            </Text>
          </View>
          <Switch
            accessibilityLabel="Share my location on the way"
            value={share}
            onValueChange={setShare}
          />
        </View>
      </Card>
      <View style={{ flex: 1 }} />
      <Text variant="muted" style={{ fontSize: 12.5, textAlign: 'center' }}>
        Afterwards, the button becomes "Home safe".
      </Text>
      <Button
        label="I'm heading home"
        onPress={() =>
          router.dismissTo({ pathname: '/crawl/[crawlId]/crew', params: { crawlId: crawl.id } })
        }
      />
    </FormScreen>
  );
}
