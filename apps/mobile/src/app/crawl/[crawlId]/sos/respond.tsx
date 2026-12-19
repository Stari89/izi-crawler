import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Check, Footprints, Navigation } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';

import { CardRows } from '@/components/CardRows';
import { FormScreen } from '@/components/FormScreen';
import { MapPlaceholder } from '@/components/MapPlaceholder';
import { NotFound } from '@/components/NotFound';
import { findCrawl, me, resetSampleSos } from '@/sample';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { SosFill } from '@/components/ui/sunset';
import { Text } from '@/components/ui/text';
import { withAlpha } from '@/theme/color';
import { colors, fonts } from '@/theme/tokens';

const rowStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: 12,
  paddingVertical: 12,
} as const;

export default function SosRespondScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  const [onMyWay, setOnMyWay] = useState(false);
  if (!crawl) return <NotFound what="Crawl" />;
  // Sample: the third member sent the SOS and the second one is already on the way.
  const sender = crawl.sos?.sender ?? crawl.members[2]?.name ?? 'Someone';
  const responder = crawl.members[1];
  return (
    <FormScreen pinBottom>
      <Stack.Screen options={{ title: 'SOS' }} />
      <SosFill
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 14,
          borderRadius: 16,
          paddingVertical: 13,
          paddingHorizontal: 14,
        }}
      >
        <View
          style={{
            width: 19,
            height: 19,
            borderRadius: 9.5,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: withAlpha(colors.white, 0.25),
          }}
        >
          <View style={{ width: 9, height: 9, borderRadius: 4.5, backgroundColor: colors.white }} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            numberOfLines={1}
            style={{ fontFamily: fonts.display, fontSize: 17, color: colors.white }}
          >
            {`${sender} needs help`}
          </Text>
          {crawl.sos ? (
            <Text style={{ fontSize: 12.5, marginTop: 3, color: colors.white, opacity: 0.92 }}>
              {crawl.sos.sentLine}
            </Text>
          ) : null}
        </View>
      </SosFill>
      <MapPlaceholder
        label="Map: the sender's live location and me"
        height={190}
        sosPin={sender.charAt(0).toUpperCase()}
      />
      <Text variant="label">On their way</Text>
      <CardRows>
        {responder ? (
          <View style={rowStyle}>
            <Avatar name={responder.name} />
            <Text style={{ flex: 1, minWidth: 0, fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>
              {responder.name}
            </Text>
          </View>
        ) : null}
        {onMyWay ? (
          <View style={rowStyle}>
            <Avatar name={me.name} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>{me.name}</Text>
              <Text variant="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                you
              </Text>
            </View>
          </View>
        ) : null}
      </CardRows>
      <View style={{ flex: 1 }} />
      {onMyWay ? (
        <Button
          label="Mark as resolved"
          icon={Check}
          onPress={() => {
            resetSampleSos();
            router.dismissTo({ pathname: '/crawl/[crawlId]/map', params: { crawlId: crawl.id } });
          }}
        />
      ) : (
        <Button label="On my way" icon={Footprints} onPress={() => setOnMyWay(true)} />
      )}
      <Button label="Open in maps" icon={Navigation} variant="outline" onPress={() => {}} />
    </FormScreen>
  );
}
