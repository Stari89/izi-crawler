import { Redirect, Stack, useIsFocused } from 'expo-router';
import { View } from 'react-native';

import { FormScreen } from '@/components/FormScreen';
import { NotFound } from '@/components/NotFound';
import { GradientCard } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { crawlTitle, isOver, useCrawl } from '@/data/crawls';
import { useStops } from '@/data/stops';
import { formatDay } from '@/lib/dates';
import { useNow } from '@/lib/use-now';
import { colors, fonts } from '@/theme/tokens';

import { RefusedRow, StopRow, useDiscardCheckIn } from './RealStopsTab';
import { useCrawlHref } from './use-ended-exit';

// The Past crawl of a crawl from the device's database: only what is true of it. The list of
// stops, their map and "Watch the montage" come with their features; how many stops there were
// is said, and a check-in of the person's own that the server refused is here to be discarded
// (the crawl's own screens are closed by now). A crawl the person left is a past crawl
// for them while it is still on: the device holds it as it was when they left, and the rest of
// it arrives when it ends.
export function RealPastCrawl({ crawlId }: { crawlId: string }) {
  const data = useCrawl(crawlId);
  const mapHref = useCrawlHref(crawlId, 'map');
  const isFocused = useIsFocused();
  const stops = useStops(crawlId);
  const { busy, said, onDiscard } = useDiscardCheckIn();
  const now = useNow();
  const blank = <View style={{ flex: 1, backgroundColor: colors.background }} />;
  if (data === undefined || stops === undefined) return blank;
  if (data === null || data.crawl.sendState === 'refused') return <NotFound what="Crawl" />;
  const { crawl, members } = data;
  // A crawl the person is in has no Past crawl: its own screens show it. Only from the top of
  // the stack: a redirect from beneath would take the place of the screen on top.
  if (!isOver(crawl)) return isFocused ? <Redirect href={mapHref} /> : blank;
  // Once it has ended it is an ended crawl, for someone who left it too.
  const hasEnded = crawl.endedAt !== null;
  // When the last member leaves, the crawl's feed has taken everyone out: there is nobody to
  // count.
  const count = stops.stops.length;
  const stopsLine = count === 0 ? 'No stops' : `${count} ${count === 1 ? 'stop' : 'stops'}`;
  const crew =
    members.length === 0
      ? stopsLine
      : `${members.length} ${members.length === 1 ? 'member' : 'members'} · ${stopsLine}`;
  return (
    <FormScreen>
      <Stack.Screen options={{ title: crawlTitle(crawl) }} />
      <GradientCard>
        <View style={{ gap: 10 }}>
          <Text variant="label">{hasEnded ? 'Ended' : 'You left this crawl'}</Text>
          <Text style={{ fontFamily: fonts.display, fontSize: 17 }}>
            {formatDay((crawl.endedAt ?? crawl.leftAt)!)}
          </Text>
          <Text variant="muted">{crew}</Text>
        </View>
      </GradientCard>
      {stops.refused.map((one) => (
        <RefusedRow
          key={one.checkInId}
          refused={one}
          busy={busy}
          onDiscard={(actionId) => void onDiscard(actionId)}
        />
      ))}
      {/* Until the list of stops is here: the stops that hold a check-in of the person's own
          that is still waiting to be sent, so that it is seen and can be discarded. */}
      {[...stops.stops]
        .reverse()
        .filter((stop) => stop.myUnsent.length > 0)
        .map((stop) => (
          <StopRow
            key={stop.id}
            stop={stop}
            now={now}
            busy={busy}
            onDiscard={(actionId) => void onDiscard(actionId)}
          />
        ))}
      {said !== null && (
        <Text testID="past-said" variant="muted">
          {said}
        </Text>
      )}
      {!hasEnded && (
        <Text variant="muted" style={{ fontSize: 12.5 }}>
          It is shown as it was when you left. The rest arrives when the crawl ends.
        </Text>
      )}
    </FormScreen>
  );
}
