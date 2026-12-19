import { router, Stack, useLocalSearchParams } from 'expo-router';
import { MapPin } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, Switch, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { NotFound } from '@/components/NotFound';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { resetToHome } from '@/navigation/go-home';
import { findCrawl, observersLocationLine } from '@/sample';
import { withAlpha } from '@/theme/color';
import { colors, fonts } from '@/theme/tokens';

const offTrack = withAlpha(colors.foreground, 0.18);

export default function LocationScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const insets = useSafeAreaInsets();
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
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{
        flexGrow: 1,
        paddingHorizontal: 18,
        paddingTop: insets.top + 26,
        paddingBottom: 22 + insets.bottom,
        gap: 12,
      }}
    >
      <Stack.Screen options={{ headerShown: false, gestureEnabled: false }} />
      <Text variant="label">Before you go</Text>
      <Text style={{ fontFamily: fonts.display, fontSize: 22, lineHeight: 27, marginBottom: 6 }}>
        Let your crew find you
      </Text>
      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={{ fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>Share my location</Text>
          <Switch
            accessibilityLabel="Share my location"
            value={sharing}
            onValueChange={setSharing}
            trackColor={{ false: offTrack, true: colors.orange }}
            thumbColor={sharing ? colors.white : colors.mutedForeground}
            ios_backgroundColor={offTrack}
          />
        </View>
        <Text variant="muted" style={{ fontSize: 12.5, marginTop: 8 }}>
          Members of this crawl see where you are, live. You can turn it off at any time.
        </Text>
        <View
          style={{
            height: 1,
            backgroundColor: colors.border,
            marginVertical: 12,
          }}
        />
        <Text variant="muted" style={{ fontSize: 12.5 }}>
          {observersLocationLine(crawl)}
        </Text>
      </Card>
      <Card>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <View
            style={{
              width: 36,
              height: 36,
              borderRadius: 11,
              backgroundColor: colors.background,
              borderWidth: 1,
              borderColor: colors.border,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <MapPin size={18} color={colors.orange} />
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={{ fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>
              SOS needs location access
            </Text>
            <Text variant="muted" style={{ fontSize: 12.5 }}>
              If you press SOS, your crew gets your location. The phone will now ask for permission.
            </Text>
          </View>
        </View>
      </Card>
      <View style={{ flex: 1 }} />
      <Button label="Continue" onPress={open} />
    </ScrollView>
  );
}
