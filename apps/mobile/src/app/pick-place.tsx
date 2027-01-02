import { Stack, useLocalSearchParams, type Href } from 'expo-router';
import { MapPin, Search } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { CardRows } from '@/components/CardRows';
import { FormScreen } from '@/components/FormScreen';
import { MapPinMarker } from '@/components/MapPinMarker';
import { MapPlaceholder } from '@/components/MapPlaceholder';
import { RealPickPlace } from '@/components/real-crawl/RealCheckIn';
import { findCrawl, nearbyVenues } from '@/sample';
import { Button } from '@/components/ui/button';
import { GradientIcon } from '@/components/ui/gradient-icon';
import { Text } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import { goBack } from '@/navigation/go-back';
import { colors, fonts } from '@/theme/tokens';

// Opened for a crawl (crawlId) or a route (routeId). For a crawl from the device's database it
// is the real screen; for a sample crawl, a route or nothing it is the sample, which ignores
// what it was opened for: choosing only goes back.
export default function PickPlaceScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId?: string }>();
  return crawlId && !findCrawl(crawlId) ? <RealPickPlace crawlId={crawlId} /> : <SamplePickPlace />;
}

function SamplePickPlace() {
  const { crawlId, routeId } = useLocalSearchParams<{ crawlId?: string; routeId?: string }>();
  // Loaded directly in the browser, the screen it was opened from is what the phone has beneath.
  const opener: Href = crawlId
    ? { pathname: '/crawl/[crawlId]/check-in', params: { crawlId } }
    : routeId
      ? { pathname: '/route/[routeId]', params: { routeId } }
      : '/crawls';
  const choose = () => goBack(opener);
  return (
    <FormScreen pinBottom>
      <Stack.Screen options={{ title: 'Pick a place' }} />
      <TextField
        placeholder="Search venues"
        accessibilityLabel="Search venues"
        leading={<Search size={18} color={colors.mutedForeground} />}
      />
      <Text variant="label" style={{ marginTop: 6 }}>
        Nearby
      </Text>
      <CardRows>
        {nearbyVenues.map((venue) => (
          <Pressable
            key={venue.id}
            accessibilityRole="button"
            accessibilityLabel={venue.name}
            onPress={choose}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 }}
          >
            <GradientIcon icon={MapPin} size={18} />
            <Text
              numberOfLines={1}
              style={{ flex: 1, fontFamily: fonts.bodySemibold, fontSize: 14.5 }}
            >
              {venue.name}
            </Text>
            <Text style={{ fontFamily: fonts.label, fontSize: 11, color: colors.mutedForeground }}>
              {venue.distance}
            </Text>
          </Pressable>
        ))}
      </CardRows>
      <Text variant="label" style={{ marginTop: 6 }}>
        Not listed?
      </Text>
      <TextField placeholder="Name of the place" accessibilityLabel="Name of the place" />
      <MapPlaceholder label="Map: the pin at my location" marker={<MapPinMarker />} height={120} />
      <Text variant="muted" style={{ fontSize: 12.5, marginTop: -4 }}>
        The pin goes where you are standing.
      </Text>
      <View style={{ flex: 1 }} />
      <Button label="Use this place" variant="outline" onPress={choose} />
    </FormScreen>
  );
}
