import { useIsFocused } from 'expo-router';
import { Clock } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Card, GradientCard } from '@/components/ui/card';
import { LiveDot } from '@/components/ui/pill';
import { Text } from '@/components/ui/text';
import { DatabaseChangingError } from '@/data/app/switching-database';
import { NotInCrawlError } from '@/data/check-ins';
import { useDatabase } from '@/data/DatabaseProvider';
import { CannotDiscardError, discard } from '@/data/outbox/outbox';
import {
  type CrawlStop,
  type RefusedCheckIn,
  type StopPerson,
  imHereToo,
  type UnsentCheckIn,
} from '@/data/stops';
import { formatDuration, formatTime } from '@/lib/dates';
import { useNow } from '@/lib/use-now';
import { colors, fonts } from '@/theme/tokens';

import { useRealCrawl, useStopsOfRealCrawl } from './real-crawl-context';

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// "Ana", "Ana and Bor", "Ana and 2 more": who checked in, whoever made the stop first.
export function peopleLine(people: readonly StopPerson[]): string {
  const [first, second, ...rest] = people.map((one) => (one.isMe ? 'You' : one.name));
  if (first === undefined) return '';
  if (second === undefined) return first;
  if (rest.length === 0) return `${first} and ${second}`;
  return `${first} and ${people.length - 1} more`;
}

// "Arrived 22:10 · So far 12 min" for the stop the crew is at, "Arrived 21:05 · Stayed 35 min"
// for one it has left, and the arrival alone where nothing says how long it lasted.
export function timesLine(stop: CrawlStop, now: string): string {
  const arrived = `Arrived ${formatTime(stop.arrivedAt)}`;
  if (stop.isCurrent) return `${arrived} · So far ${formatDuration(stop.arrivedAt, now)}`;
  if (stop.leftAt === null) return arrived;
  return `${arrived} · Stayed ${formatDuration(stop.arrivedAt, stop.leftAt)}`;
}

const ON_ITS_WAY =
  'A try to send it has gone out. It can be discarded only once the server has answered.';

// The person's own check-in here that has not been sent, with "Discard". A check-in that made
// the stop says so on the stop itself; one that only added the person to it says so here.
export function Unsent({
  unsent,
  placeName,
  madeTheStop,
  busy,
  onDiscard,
}: {
  unsent: UnsentCheckIn;
  placeName: string;
  madeTheStop: boolean;
  busy: boolean;
  onDiscard: (actionId: string) => void;
}) {
  return (
    <View style={styles.unsent}>
      <View style={styles.spread}>
        <View style={styles.waiting}>
          <Clock size={14} color={colors.mutedForeground} />
          <Text style={styles.sub}>
            {madeTheStop ? 'Waiting to send' : 'Your check-in is waiting to send'}
          </Text>
        </View>
        <Button
          variant="outline"
          size="sm"
          label="Discard"
          accessibilityLabel={`Discard the check-in at ${placeName}`}
          disabled={busy || unsent.onItsWay}
          onPress={() => onDiscard(unsent.actionId)}
        />
      </View>
      {unsent.onItsWay && <Text style={styles.sub}>{ON_ITS_WAY}</Text>}
    </View>
  );
}

// `onHereToo` is given for the stop the crew is at, while this person has no check-in there:
// the row then has "I'm here too".
export function StopRow({
  stop,
  now,
  busy,
  onDiscard,
  onHereToo,
}: {
  stop: CrawlStop;
  now: string;
  busy: boolean;
  onDiscard: (actionId: string) => void;
  onHereToo?: () => void;
}) {
  const isWaiting = stop.sendState === 'waiting';
  const body = (
    <>
      {/* Only what the server has not got is dimmed; its "Discard" stays clear. */}
      <View style={isWaiting ? styles.dimmed : null}>
        <Text numberOfLines={1} style={styles.name}>
          {stop.placeName}
        </Text>
        <View style={styles.subRow}>
          {stop.isCurrent && (
            <View style={styles.dot}>
              <LiveDot />
            </View>
          )}
          <Text numberOfLines={1} style={styles.sub}>
            {timesLine(stop, now)}
          </Text>
        </View>
        <Text numberOfLines={1} style={[styles.sub, styles.people]}>
          {peopleLine(stop.people)}
        </Text>
      </View>
      {onHereToo && (
        <View style={styles.hereToo}>
          {/* Named with its place: the Check in screen, which can be open over this tab, has a
              button with the same words. */}
          <Button
            size="sm"
            label="I'm here too"
            accessibilityLabel={`I'm here too, at ${stop.placeName}`}
            disabled={busy}
            onPress={onHereToo}
          />
        </View>
      )}
      {stop.myUnsent.map((unsent, index) => (
        <Unsent
          key={unsent.checkInId}
          unsent={unsent}
          placeName={stop.placeName}
          madeTheStop={isWaiting && index === 0}
          busy={busy}
          onDiscard={onDiscard}
        />
      ))}
    </>
  );
  return (
    <View testID={stop.isCurrent ? 'stop-current' : 'stop'}>
      {stop.isCurrent ? (
        <GradientCard className="px-[14px] py-[13px]">{body}</GradientCard>
      ) : (
        <Card className="px-[14px] py-[13px]">{body}</Card>
      )}
    </View>
  );
}

// A check-in of the person's own that the server would not take. It is in no stop: nobody else
// has it. It stays, with the reason, until it is discarded; it is not red (red is for SOS).
export function RefusedRow({
  refused,
  busy,
  onDiscard,
}: {
  refused: RefusedCheckIn;
  busy: boolean;
  onDiscard: (actionId: string) => void;
}) {
  return (
    <Card className="px-[14px] py-[13px]">
      <View style={styles.spread}>
        <View style={styles.fill}>
          <Text numberOfLines={1} style={styles.name}>
            {refused.placeName}
          </Text>
          <Text style={[styles.sub, styles.people]}>{`Not sent: ${refused.reason}`}</Text>
        </View>
        <Button
          variant="outline"
          size="sm"
          label="Discard"
          accessibilityLabel={`Discard the check-in at ${refused.placeName}`}
          disabled={busy}
          onPress={() => onDiscard(refused.actionId)}
        />
      </View>
    </Card>
  );
}

// "Discard" of a check-in that was not sent, for the screens that offer it.
export function useDiscardCheckIn() {
  const database = useDatabase();
  const [busy, setBusy] = useState(false);
  // The same, known at once: two presses can come before the render that turns the button off.
  const discarding = useRef(false);
  const [said, setSaid] = useState<string | null>(null);

  const onDiscard = async (actionId: string) => {
    if (discarding.current) return;
    discarding.current = true;
    setBusy(true);
    setSaid(null);
    try {
      await discard(database, actionId);
    } catch (error) {
      setSaid(
        error instanceof CannotDiscardError
          ? 'The check-in is already on its way to the server and cannot be discarded.'
          : `Could not discard the check-in: ${messageOf(error)}`,
      );
    }
    discarding.current = false;
    setBusy(false);
  };
  return { busy, said, onDiscard, clear: () => setSaid(null) };
}

// "I'm here too" on the stop the crew is at: one tap adds this person to it, with no screen
// between and no second stop. It needs no connection, and reads no location: the place has its
// pin. A press that lands as the crew moves on writes nothing.
export function useImHereToo(crawlId: string) {
  const database = useDatabase();
  const [busy, setBusy] = useState(false);
  // The same, known at once: two presses can come before the render that turns the button off.
  const sending = useRef(false);
  const [said, setSaid] = useState<string | null>(null);

  const onHereToo = async (stop: CrawlStop) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setSaid(null);
    try {
      const outcome = await imHereToo(database, { crawlId, placeId: stop.placeId });
      if (outcome === 'moved') setSaid('The crew has moved on. You were not checked in.');
    } catch (error) {
      // No longer in the crawl: its screens are closing, and that says it.
      if (!(error instanceof NotInCrawlError)) {
        setSaid(
          error instanceof DatabaseChangingError
            ? 'Could not check in just now. Try again.'
            : `Could not check in: ${messageOf(error)}`,
        );
      }
    }
    sending.current = false;
    setBusy(false);
  };
  return { busy, said, onHereToo, clear: () => setSaid(null) };
}

// The Stops tab of a crawl from the device's database: every stop, the newest first, with when
// the crew arrived, how long it stayed and who checked in. A stop this person made with no
// connection shows at once, dimmed, with "Waiting to send" and "Discard". The stop the crew is
// at has "I'm here too" for a person who has not checked in there.
export function RealStopsTab() {
  const { crawl } = useRealCrawl();
  const data = useStopsOfRealCrawl();
  const now = useNow();
  const discarding = useDiscardCheckIn();
  const hereToo = useImHereToo(crawl.id);
  // One line for the tab: a press takes away what the other kind of press said, and the two
  // kinds never run at once.
  const busy = discarding.busy || hereToo.busy;
  const { said } = discarding;
  // The same, known at once: two presses of different kinds can come before the render that
  // turns the buttons off.
  const acting = useRef(false);
  const alone = async (press: () => Promise<void>) => {
    if (acting.current) return;
    acting.current = true;
    try {
      await press();
    } finally {
      acting.current = false;
    }
  };
  const onDiscard = (actionId: string) =>
    alone(() => {
      hereToo.clear();
      return discarding.onDiscard(actionId);
    });
  const onHereToo = (stop: CrawlStop) =>
    alone(() => {
      discarding.clear();
      return hereToo.onHereToo(stop);
    });
  const isFocused = useIsFocused();
  // A line about a press does not wait for the person on another tab.
  if (!isFocused && hereToo.said !== null) hereToo.clear();
  if (!isFocused && discarding.said !== null) discarding.clear();

  if (data === undefined) return <View style={styles.fill} />;
  const { stops, refused } = data;
  if (stops.length === 0 && refused.length === 0) {
    return (
      <View style={styles.empty}>
        <Text variant="muted">No stops yet</Text>
      </View>
    );
  }
  const newestFirst = [...stops].reverse();
  const line = hereToo.said ?? said;
  return (
    <ScrollView contentContainerStyle={styles.container}>
      {refused.map((one) => (
        <RefusedRow
          key={one.checkInId}
          refused={one}
          busy={busy}
          onDiscard={(actionId) => void onDiscard(actionId)}
        />
      ))}
      {line !== null && (
        <Text testID="stops-said" variant="muted" style={styles.said}>
          {line}
        </Text>
      )}
      <Text variant="label">{stops.length === 0 ? 'No stops yet' : `Stops · ${stops.length}`}</Text>
      {newestFirst.map((stop) => (
        <StopRow
          key={stop.id}
          stop={stop}
          now={now}
          busy={busy}
          onDiscard={(actionId) => void onDiscard(actionId)}
          onHereToo={stop.isCurrent && !stop.iAmHere ? () => void onHereToo(stop) : undefined}
        />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  container: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 16, gap: 10 },
  spread: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  dimmed: { opacity: 0.55 },
  name: { fontFamily: fonts.bodySemibold, fontSize: 14.5 },
  subRow: { flexDirection: 'row', alignItems: 'center', marginTop: 2 },
  dot: { marginRight: 6 },
  sub: { flexShrink: 1, fontFamily: fonts.body, fontSize: 12.5, color: colors.mutedForeground },
  people: { marginTop: 2 },
  hereToo: { marginTop: 10, alignItems: 'flex-start' },
  unsent: { marginTop: 10, gap: 6 },
  waiting: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 },
  said: { fontSize: 12.5 },
});
