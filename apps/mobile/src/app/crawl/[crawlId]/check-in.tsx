import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Check, MapPin } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { FormScreen } from '@/components/FormScreen';
import { OptionRow } from '@/components/OptionRow';
import { RealCheckIn } from '@/components/real-crawl/RealCheckIn';
import { type Crawl as SampleCrawl, findCrawl, nearbyVenues } from '@/sample';
import { Button } from '@/components/ui/button';
import { GradientIcon } from '@/components/ui/gradient-icon';
import { GradientText } from '@/components/ui/gradient-text';
import { Pill } from '@/components/ui/pill';
import { Text } from '@/components/ui/text';
import { goBack } from '@/navigation/go-back';
import { webKeyActivation } from '@/theme/platform';
import { colors, fonts } from '@/theme/tokens';

// A sample crawl is drawn by the sample's screen, a crawl from the database by its own (see the
// tabs layout).
export default function CheckInScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const sample = findCrawl(crawlId);
  return sample ? <SampleCheckIn crawl={sample} /> : <RealCheckIn crawlId={crawlId} />;
}

function SampleCheckIn({ crawl }: { crawl: SampleCrawl }) {
  const [selected, setSelected] = useState(nearbyVenues[0]?.id);
  const current = crawl.stops.find((stop) => stop.state === 'current')?.name;
  const next = crawl.stops.find((stop) => stop.state === 'ahead')?.name;
  const somewhereElse = () =>
    router.push({ pathname: '/pick-place', params: { crawlId: crawl.id } });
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
          <OptionRow
            key={venue.id}
            selected={on}
            onPress={() => setSelected(venue.id)}
            title={venue.name}
            accessibilityLabel={`${venue.name}${note ? `, ${note}` : ''}, ${venue.distance}`}
            trailing={
              <Text
                style={{ fontFamily: fonts.label, fontSize: 11, color: colors.mutedForeground }}
              >
                {venue.distance}
              </Text>
            }
          >
            {note ? <Pill label={note} /> : null}
          </OptionRow>
        );
      })}
      <Pressable
        accessibilityRole="link"
        accessibilityLabel="Somewhere else"
        {...webKeyActivation('link', somewhereElse)}
        onPress={somewhereElse}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 }}
      >
        <GradientIcon icon={MapPin} size={16} />
        <GradientText accessible={false} style={{ fontFamily: fonts.bodySemibold, fontSize: 14 }}>
          Somewhere else
        </GradientText>
      </Pressable>
      <View style={{ flex: 1 }} />
      <Button
        label="Check in"
        icon={Check}
        // Loaded directly in the browser, the crawl is what the phone has beneath.
        onPress={() => goBack({ pathname: '/crawl/[crawlId]/map', params: { crawlId: crawl.id } })}
      />
    </FormScreen>
  );
}
