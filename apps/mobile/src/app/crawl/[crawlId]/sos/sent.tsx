import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Check, Phone } from 'lucide-react-native';
import { useEffect } from 'react';
import { BackHandler, View } from 'react-native';

import { CardRows } from '@/components/CardRows';
import { FormScreen } from '@/components/FormScreen';
import { MapPlaceholder } from '@/components/MapPlaceholder';
import { NotFound } from '@/components/NotFound';
import { findCrawl, me, resetSampleSos, useSampleSos } from '@/sample';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { withAlpha } from '@/theme/color';
import { colors, fonts } from '@/theme/tokens';

export default function SosSentScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  const state = useSampleSos();
  const locked = state.kind === 'mine';
  // The way out is "I'm fine, end SOS": Android's back button does nothing while the SOS is on.
  useEffect(() => {
    if (!locked) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => subscription.remove();
  }, [locked]);
  if (!crawl) return <NotFound what="Crawl" />;
  // Sample: the first member after the user has already responded.
  const responder = crawl.members[1];
  const waiting = crawl.members.length - 2;
  return (
    <FormScreen pinBottom>
      <Stack.Screen
        options={{ title: 'SOS sent', headerBackVisible: false, gestureEnabled: false }}
      />
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 14,
          borderRadius: 16,
          borderWidth: 1,
          borderColor: withAlpha(colors.sos, 0.55),
          backgroundColor: withAlpha(colors.sos, 0.12),
          paddingVertical: 12,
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
            backgroundColor: withAlpha(colors.sos, 0.25),
          }}
        >
          <View style={{ width: 9, height: 9, borderRadius: 4.5, backgroundColor: colors.sos }} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>Your SOS is on</Text>
          <Text variant="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
            The crew sees where you are until you end it.
          </Text>
        </View>
      </View>
      <MapPlaceholder
        label="Map: me and the members who share location"
        height={190}
        sosPin={me.name.charAt(0).toUpperCase()}
      />
      <Text variant="label">On their way</Text>
      <CardRows>
        {responder && crawl.sos ? (
          <View
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 }}
          >
            <Avatar name={responder.name} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>
                {responder.name}
              </Text>
              <Text variant="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                {crawl.sos.responderLine}
              </Text>
            </View>
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 }}>
          <View
            style={{
              width: 34,
              height: 34,
              borderRadius: 17,
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: 1,
              borderStyle: 'dashed',
              borderColor: withAlpha(colors.white, 0.2),
            }}
          >
            <Text variant="muted">…</Text>
          </View>
          <Text variant="muted" style={{ flex: 1, minWidth: 0, fontSize: 13.5 }}>
            {`Waiting for the others (${waiting})…`}
          </Text>
        </View>
      </CardRows>
      <View style={{ flex: 1 }} />
      <Button
        label="I'm fine, end SOS"
        icon={Check}
        onPress={() => {
          // Free the app first, or the lock would send the user straight back here.
          resetSampleSos();
          const map = { pathname: '/crawl/[crawlId]/map', params: { crawlId: crawl.id } } as const;
          if (router.canGoBack()) {
            router.dismissTo(map);
          } else {
            // The lock replaced the stack, so nothing is under this screen: rebuild it.
            router.replace('/crawls');
            router.push(map);
          }
        }}
      />
      <Button label="Call 112" icon={Phone} variant="outline" onPress={() => {}} />
    </FormScreen>
  );
}
