import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Check, MapPin } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { FormScreen } from '@/components/FormScreen';
import { NotFound } from '@/components/NotFound';
import { findCrawl, nearbyVenues } from '@/sample';
import { Button } from '@/components/ui/button';
import { GradientIcon } from '@/components/ui/gradient-icon';
import { GradientText } from '@/components/ui/gradient-text';
import { Pill } from '@/components/ui/pill';
import { Sunset } from '@/components/ui/sunset';
import { Text } from '@/components/ui/text';
import { withAlpha } from '@/theme/color';
import { colors, fonts } from '@/theme/tokens';

export default function CheckInScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  const [selected, setSelected] = useState(nearbyVenues[0]?.id);
  if (!crawl) return <NotFound what="Crawl" />;
  const current = crawl.stops.find((stop) => stop.state === 'current')?.name;
  const next = crawl.stops.find((stop) => stop.state === 'ahead')?.name;
  return (
    <FormScreen pinBottom>
      <Stack.Screen options={{ title: 'Check in' }} />
      <Text accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: 19 }}>
        Where is the crew?
      </Text>
      <Text variant="muted" style={{ marginTop: -4 }}>
        Checking in moves the whole crew.
      </Text>
      {nearbyVenues.map((venue) => {
        const note =
          venue.name === next
            ? 'next on the route'
            : venue.name === current
              ? 'current stop'
              : undefined;
        const on = selected === venue.id;
        return (
          <Pressable
            key={venue.id}
            accessibilityRole="radio"
            accessibilityState={{ selected: on, checked: on }}
            onPress={() => setSelected(venue.id)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              padding: 14,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: on ? colors.orange : colors.border,
              backgroundColor: on ? withAlpha(colors.orange, 0.06) : colors.card,
            }}
          >
            {on ? (
              <Sunset
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 11,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Check size={14} color={colors.white} strokeWidth={3} />
              </Sunset>
            ) : (
              <View
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 11,
                  borderWidth: 1.5,
                  borderColor: colors.mutedForeground,
                }}
              />
            )}
            <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
              <Text numberOfLines={1} style={{ fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>
                {venue.name}
              </Text>
              {note ? <Pill label={note} /> : null}
            </View>
            <Text style={{ fontFamily: fonts.label, fontSize: 11, color: colors.mutedForeground }}>
              {venue.distance}
            </Text>
          </Pressable>
        );
      })}
      <Pressable
        accessibilityRole="link"
        accessibilityLabel="Somewhere else"
        onPress={() => router.push({ pathname: '/pick-place', params: { crawlId: crawl.id } })}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 }}
      >
        <GradientIcon icon={MapPin} size={16} />
        <GradientText accessible={false} style={{ fontFamily: fonts.bodySemibold, fontSize: 14 }}>
          Somewhere else
        </GradientText>
      </Pressable>
      <View style={{ flex: 1 }} />
      <Button label="Check in" icon={Check} onPress={() => router.back()} />
    </FormScreen>
  );
}
