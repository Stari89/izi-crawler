import { Redirect, router, Stack, useIsFocused } from 'expo-router';
import { View } from 'react-native';

import { FormScreen } from '@/components/FormScreen';
import { NotFound } from '@/components/NotFound';
import { NumberedStops } from '@/components/NumberedStops';
import { GradientCard } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { crawlTitle, isOver, useCrawl } from '@/data/crawls';
import { type CrawlStop, useStops } from '@/data/stops';
import { formatDay, formatDuration, formatTime } from '@/lib/dates';
import { colors, fonts } from '@/theme/tokens';

import { RefusedRow, useDiscardCheckIn, WaitingLine } from './RealStopsTab';
import { useCrawlHref, useStopHref } from './use-ended-exit';

// "22:10 · 35 min": when the crew arrived and how long it stayed. The time alone where nothing
// says how long: the last stop of a crawl the person left, which is still on.
export function pastStopLine(stop: CrawlStop): string {
  const arrived = formatTime(stop.arrivedAt);
  return stop.leftAt === null
    ? arrived
    : `${arrived} · ${formatDuration(stop.arrivedAt, stop.leftAt)}`;
}

// The Past crawl of a crawl from the device's database: only what is true of it. The card says
// how many stops there were, and under it they are listed, the oldest first and numbered, each
// with when the crew arrived and how long it stayed; a stop opens the Stop screen, read-only but for
// "Discard" of a check-in of the person's own that still waits.
// Their map and "Watch the montage" come with their features. A check-in of the person's own
// that the server refused is here to be discarded (the crawl's own screens are closed by now);
// one that still waits to be sent says so on its stop, and is discarded on the Stop screen. A crawl the person left is a past
// crawl for them while it is still on: the device holds it as it was when they left, and the
// rest of it arrives when it ends.
export function RealPastCrawl({ crawlId }: { crawlId: string }) {
  const data = useCrawl(crawlId);
  const mapHref = useCrawlHref(crawlId, 'map');
  const stopHref = useStopHref(crawlId);
  const isFocused = useIsFocused();
  const stops = useStops(crawlId);
  const { busy, said, onDiscard } = useDiscardCheckIn();
  const blank = <View style={{ flex: 1, backgroundColor: colors.background }} />;
  if (data === undefined || stops === undefined) return blank;
  if (data === null || data.crawl.sendState === 'refused') return <NotFound what="Crawl" />;
  const { crawl, members } = data;
  // A crawl the person is in has no Past crawl: its own screens show it. Only from the top of
  // the stack: a redirect from beneath would take the place of the screen on top.
  if (!isOver(crawl)) return isFocused ? <Redirect href={mapHref} /> : blank;
  // Once it has ended it is an ended crawl, for someone who left it too.
  // Not yet while the device holds it only as it was when the person left: its end has come,
  // and the rest of it has not.
  const hasEnded = crawl.endedAt !== null && !stops.restArrives;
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
            {formatDay((hasEnded ? crawl.endedAt : crawl.leftAt)!)}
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
      {said !== null && (
        <Text testID="past-said" variant="muted">
          {said}
        </Text>
      )}
      {count > 0 && (
        <View testID="past-stops" style={{ gap: 12 }}>
          <Text variant="label">Stops</Text>
          <NumberedStops
            stops={stops.stops.map((stop) => ({
              id: stop.id,
              name: stop.placeName,
              detail: pastStopLine(stop),
              // Only what the server has not got is dimmed.
              dimmed: stop.sendState === 'waiting',
              below:
                stop.myUnsent.length === 0
                  ? undefined
                  : stop.myUnsent.map((unsent, index) => (
                      <WaitingLine
                        key={unsent.checkInId}
                        madeTheStop={stop.sendState === 'waiting' && index === 0}
                      />
                    )),
            }))}
            onPress={(stopId) => router.push(stopHref(stopId))}
          />
        </View>
      )}
      {!hasEnded && (
        <Text variant="muted" style={{ fontSize: 12.5 }}>
          It is shown as it was when you left. The rest arrives when the crawl ends.
        </Text>
      )}
    </FormScreen>
  );
}
