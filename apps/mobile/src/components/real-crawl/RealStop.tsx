import { PLACE_NAME_MAX_LENGTH } from '@izi-crawler/shared';
import { router, Stack, useFocusEffect, useGlobalSearchParams } from 'expo-router';
import { Check, MapPin, User } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { CardRows } from '@/components/CardRows';
import { FormScreen } from '@/components/FormScreen';
import { NEEDS_CONNECTION, NO_SERVER } from '@/components/join-lines';
import { NotFound } from '@/components/NotFound';
import { OptionRow } from '@/components/OptionRow';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card, GradientCard } from '@/components/ui/card';
import { LiveDot } from '@/components/ui/pill';
import { Text } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import { useAppData } from '@/data/app/AppDataProvider';
import {
  changeVenue,
  type ChangeVenueOutcome,
  undoCheckIn,
  type UndoCheckInOutcome,
} from '@/data/check-in-changes';
import { isSameName, isValidPlaceName } from '@/data/check-ins';
import { isIn, useCrawl } from '@/data/crawls';
import { useDatabase } from '@/data/DatabaseProvider';
import { useOffline } from '@/data/online';
import { type CrawlStop, type CrawlStops, type StopPerson, stopWith, useStops } from '@/data/stops';
import { useLivePull } from '@/data/sync/use-live-pull';
import { formatTime } from '@/lib/dates';
import { useNow } from '@/lib/use-now';
import { goBack } from '@/navigation/go-back';
import { hiddenFromScreenReaders } from '@/theme/platform';
import { colors, fonts } from '@/theme/tokens';

import { useCheckInCrawl, useIsOpen } from './RealCheckIn';
import { timesLine, Unsent, useDiscardCheckIn } from './RealStopsTab';
import { useCrawlHref, useEndedExit, useStopHref } from './use-ended-exit';

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// No answer came, and the call is not made again by itself: it may have got through.
const UNREACHED =
  'Could not reach the server. If it got through all the same, the stop shows it when you are back online.';
const ENDED = 'The crawl has ended.';
const NOT_IN_IT = 'You are no longer in this crawl.';
const SAME_MOMENT = 'The crawl changed at the same moment. Try again.';
const GONE = 'This stop is no longer there.';

// What the Stop screen says after "Undo check-in". Null: it is done and shows.
export function undoLine(outcome: UndoCheckInOutcome): string | null {
  switch (outcome) {
    case 'undone':
      return null;
    case 'undone-unseen':
      return 'The check-in was undone. It shows here after the next sync.';
    case 'gone':
      return 'That check-in was undone already.';
    case 'not-yours':
      return 'Only whoever checked in, or an admin, can undo a check-in.';
    case 'ended':
      return ENDED;
    case 'not-found':
      return NOT_IN_IT;
    case 'try-again':
      return SAME_MOMENT;
    case 'off':
      return NO_SERVER;
    case 'unreached':
      return UNREACHED;
    case 'failed':
      return 'The server could not undo it. Try again.';
  }
}

// What "Change venue" says after its press. Null: it is done and shows; the screen closes.
export function venueLine(outcome: ChangeVenueOutcome): string | null {
  switch (outcome) {
    case 'changed':
      return null;
    case 'changed-unseen':
      return 'The venue was changed. It shows here after the next sync.';
    case 'stop-changed':
      return 'The stop changed at the same moment, and nothing was moved. Look at it again, then try once more.';
    case 'too-many':
      // For the rest of the crawl: nothing here may say "later".
      return 'The venues of this crawl were changed too many times. No venue can be changed in this crawl any more.';
    case 'place-taken':
      return 'This place cannot be used. Choose another place, or another name.';
    case 'place-waits':
      return 'Your check-in at that place is not sent yet. The stop can move there once it is.';
    case 'no-place':
      return 'That place is not there any more. Choose another.';
    case 'not-yours':
      return 'Only whoever checked in first at this stop, or an admin, can change its venue.';
    case 'ended':
      return ENDED;
    case 'not-found':
      return NOT_IN_IT;
    case 'try-again':
      return SAME_MOMENT;
    case 'off':
      return NO_SERVER;
    case 'unreached':
      return UNREACHED;
    case 'failed':
      return 'The server could not change the venue. Try again.';
  }
}

// The stop an address names. The address has one check-in of the stop, and the stop is the one
// that holds it now. That check-in can go while the stop stays (it was undone, and others are
// there), so the check-ins the stop was last seen with are remembered, and any of them finds
// it. Null: none of them is in a stop (any more). Remembered for one address in one database:
// a route opened by its address in a running app (Screenshots) reuses the screen.
function useStopOfAddress(
  stops: CrawlStops | undefined,
  crawlId: string,
  stopId: string,
): CrawlStop | null | undefined {
  const { fixture } = useGlobalSearchParams<{ fixture?: string }>();
  const of = `${crawlId} ${stopId} ${typeof fixture === 'string' ? fixture : ''}`;
  const [seen, setSeen] = useState<{ of: string; ids: readonly string[] }>({ of, ids: [] });
  if (stops === undefined) return undefined;
  const known = seen.of === of ? seen.ids : [];
  let stop = stopWith(stops, stopId);
  for (const id of known) stop ??= stopWith(stops, id);
  if (stop === undefined) return null;
  const ids = stop.checkInIds;
  if (seen.of !== of || ids.length !== known.length || ids.some((id, at) => id !== known[at])) {
    setSeen({ of, ids });
  }
  return stop;
}

// How a person is called on their row, and in the question about their check-in. A check-in
// with no name (its person deleted their data) is drawn as that: no name is made up for it.
const rowName = (person: StopPerson) => (person.isMe ? 'You' : person.name);
const whose = (person: StopPerson) =>
  person.isMe ? 'your' : person.hasName ? `${person.name}'s` : 'this';

function PersonRow({
  person,
  madeTheStop,
  onUndo,
  isOff,
}: {
  person: StopPerson;
  madeTheStop: boolean;
  // Given when this person may undo the row's check-in.
  onUndo?: () => void;
  isOff: boolean;
}) {
  const nobody = !person.hasName && !person.isMe;
  const what = madeTheStop ? 'Checked the crew in' : 'Here too';
  const twice = person.count > 1 ? ` · ${person.count} check-ins` : '';
  return (
    <View testID="stop-person" style={styles.row}>
      {nobody ? (
        <View {...hiddenFromScreenReaders} style={styles.nobody}>
          <User size={16} color={colors.mutedForeground} />
        </View>
      ) : (
        <Avatar name={person.name} />
      )}
      <View style={styles.fill}>
        <Text numberOfLines={1} style={[styles.name, nobody && styles.muted]}>
          {rowName(person)}
        </Text>
        <Text numberOfLines={1} style={styles.sub}>
          {`${what} · ${formatTime(person.at)}${twice}`}
        </Text>
      </View>
      {onUndo && (
        <Button
          variant="outline"
          size="sm"
          label="Undo"
          accessibilityLabel={`Undo ${whose(person)} check-in`}
          disabled={isOff}
          onPress={onUndo}
        />
      )}
    </View>
  );
}

// The Stop screen of a crawl from the device's database: when the crew arrived, how long it
// stayed, and who checked in, whoever made the stop first. No map and no photos yet.
//
// In a crawl the person is in, whoever may can change the stop's venue and undo a check-in;
// both need a connection, and the device writes nothing itself: the server is asked, and the
// sync that follows brings the change. The person's own check-in that has not been sent has
// "Discard" in their place, which needs no connection.
//
// It is the one screen of a crawl that is also for a crawl that is over (the Past crawl opens
// it): there it is read-only, but for "Discard". Someone who left sees the stop as the device
// holds it: as it was when they left, and whole once the crawl has ended.
export function RealStop({ crawlId, stopId }: { crawlId: string; stopId: string }) {
  const appData = useAppData();
  const data = useCrawl(crawlId);
  const stops = useStops(crawlId);
  const stop = useStopOfAddress(stops, crawlId, stopId);
  const endedExit = useEndedExit(data === null ? null : data?.crawl);
  const stopsHref = useCrawlHref(crawlId, 'stops');
  const pastHref = useCrawlHref(crawlId, 'past');
  const stopHref = useStopHref(crawlId);
  useLivePull(data != null && isIn(data.crawl));
  const offline = useOffline();
  const now = useNow();
  const discarding = useDiscardCheckIn();
  // The check-in whose undo is asked about, by its person's row.
  const [asking, setAsking] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  // The same, known at once: two presses can come before the render that turns the buttons off,
  // and an undo and a discard never run at once.
  const acting = useRef(false);
  const [said, setSaid] = useState<string | null>(null);
  // Change venue was opened from here and is still on top.
  const opening = useRef(false);
  useFocusEffect(
    useCallback(() => {
      opening.current = false;
    }, []),
  );

  const blank = <View style={styles.blank} />;
  if (data === undefined || stop === undefined || endedExit === 'blank') return blank;
  if (data === null || data.crawl.sendState === 'refused') return <NotFound what="Crawl" />;
  const back = () => goBack(isIn(data.crawl) ? stopsHref : pastHref);
  if (stop === null) {
    return (
      <FormScreen>
        <Stack.Screen options={{ title: 'Stop' }} />
        <Text testID="stop-gone" variant="muted">
          {GONE}
        </Text>
        <Button variant="outline" label="Back" onPress={back} />
      </FormScreen>
    );
  }

  const busy = isSending || discarding.busy;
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
      setSaid(null);
      return discarding.onDiscard(actionId);
    });
  const onUndo = (checkInId: string) =>
    alone(async () => {
      setIsSending(true);
      setSaid(null);
      discarding.clear();
      try {
        // The crawl's ID as the device's row has it, not as the address spells it.
        setSaid(undoLine(await undoCheckIn(appData, data.crawl.id, checkInId)));
      } catch (error) {
        setSaid(`Could not undo the check-in: ${messageOf(error)}`);
      }
      setIsSending(false);
      setAsking(null);
    });

  // The question stays with its person's row. When the row goes, or has nothing to undo any
  // more (someone else undid it, the person is no admin any more), the question goes with it.
  const asked = stop.people.find((one) => one.checkInId === asking && one.undo !== null);
  if (asking !== null && !asked && !isSending) setAsking(null);
  const open = (person: StopPerson) => {
    setSaid(null);
    discarding.clear();
    setAsking(person.checkInId);
  };

  const isWaiting = stop.sendState === 'waiting';
  const head = (
    <>
      <View style={styles.spread}>
        {stop.isCurrent && <LiveDot />}
        <Text style={styles.sub}>{timesLine(stop, now)}</Text>
      </View>
      {/* A stop the person made that waits says so on their row, with "Discard". */}
    </>
  );
  const line = said ?? discarding.said;
  return (
    <FormScreen>
      <Stack.Screen options={{ title: stop.placeName }} />
      {stop.isCurrent ? <GradientCard>{head}</GradientCard> : <Card>{head}</Card>}
      {stop.changeVenueWith !== null && (
        <>
          <Button
            variant="outline"
            label="Change venue"
            icon={MapPin}
            disabled={offline || busy}
            onPress={() => {
              // Two presses can come before the screen is covered: one Change venue, not two.
              if (opening.current) return;
              opening.current = true;
              router.push(stopHref(stop.id, 'venue'));
            }}
          />
          {offline && (
            <Text testID="venue-needs-connection" variant="muted" style={styles.small}>
              {NEEDS_CONNECTION}
            </Text>
          )}
        </>
      )}
      <Text variant="label">{`Checked in · ${stop.people.length}`}</Text>
      <CardRows>
        {stop.people.map((person, index) => {
          const isAsked = asked?.checkInId === person.checkInId;
          const undoId = person.undo;
          return (
            <View key={person.checkInId} style={styles.person}>
              <PersonRow
                person={person}
                madeTheStop={index === 0}
                isOff={offline || busy}
                onUndo={undoId !== null && !isAsked ? () => open(person) : undefined}
              />
              {undoId !== null && isAsked && (
                <View testID="undo-question" style={styles.question}>
                  <Text style={styles.name}>{`Undo ${whose(person)} check-in?`}</Text>
                  <Text variant="muted">
                    {/* Whether someone else can check in again is not known here: they may
                        have left the crawl. */}
                    {person.isMe
                      ? 'It cannot be brought back. You can check in again.'
                      : 'It cannot be brought back.'}
                  </Text>
                  {offline && (
                    <Text variant="muted" style={styles.small}>
                      {NEEDS_CONNECTION}
                    </Text>
                  )}
                  <Button
                    variant="outline"
                    label={isSending ? 'Undoing...' : 'Undo check-in'}
                    disabled={offline || busy}
                    onPress={() => void onUndo(undoId)}
                  />
                  <Button
                    variant="ghost"
                    label="Cancel"
                    disabled={isSending}
                    onPress={() => setAsking(null)}
                  />
                </View>
              )}
              {person.isMe &&
                stop.myUnsent.map((unsent, at) => (
                  <Unsent
                    key={unsent.checkInId}
                    unsent={unsent}
                    placeName={stop.placeName}
                    madeTheStop={isWaiting && at === 0}
                    busy={busy}
                    onDiscard={(actionId) => void onDiscard(actionId)}
                  />
                ))}
            </View>
          );
        })}
      </CardRows>
      {offline && asked === undefined && stop.people.some((one) => one.undo !== null) && (
        <Text testID="undo-needs-connection" variant="muted" style={styles.small}>
          {NEEDS_CONNECTION}
        </Text>
      )}
      {line !== null && (
        <Text testID="stop-said" variant="muted">
          {line}
        </Text>
      )}
    </FormScreen>
  );
}

// The crawl's other places, the most recently visited first, each once: where the stop can
// move to besides a new name.
function otherPlaces({ stops }: CrawlStops, stop: CrawlStop) {
  const seen = new Set([stop.placeId]);
  const places: { placeId: string; name: string }[] = [];
  for (const other of [...stops].reverse()) {
    if (seen.has(other.placeId)) continue;
    seen.add(other.placeId);
    places.push({ placeId: other.placeId, name: other.placeName });
  }
  return places;
}

// "Change venue" of a stop, of a crawl from the device's database: the crawl's other places and
// a field for a new name. The stop moves as a whole, and a new place keeps the stop's pin, so no
// location is read. It needs a connection; the device writes nothing itself. Done, the Stop
// screen beneath shows it. When it cannot be done the screen says why and stays.
export function RealChangeVenue({ crawlId, stopId }: { crawlId: string; stopId: string }) {
  const appData = useAppData();
  const database = useDatabase();
  const { instead, id } = useCheckInCrawl(crawlId);
  const stops = useStops(crawlId);
  const stop = useStopOfAddress(stops, crawlId, stopId);
  const stopHref = useStopHref(crawlId);
  const offline = useOffline();
  const isOpen = useIsOpen();
  const [chosen, setChosen] = useState<string>();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  // The same, known at once: two presses can come before the render that turns the button off.
  const sending = useRef(false);
  const [said, setSaid] = useState<string | null>(null);

  if (instead !== null) return instead;
  if (stops === undefined || stop === undefined) {
    return <View style={styles.blank} />;
  }
  const back = () => goBack(stopHref(stop?.id ?? stopId));
  const title = <Stack.Screen options={{ title: 'Change venue' }} />;
  // While the answer is on its way the screen stays as it is: the sync that brings the change
  // comes before the answer is told.
  const cannot =
    stop === null
      ? GONE
      : stop.changeVenueWith === null && !busy
        ? 'Only whoever checked in first at this stop, or an admin, can change its venue.'
        : null;
  if (stop === null || cannot !== null) {
    return (
      <FormScreen>
        {title}
        <Text testID="venue-said" variant="muted">
          {cannot}
        </Text>
        <Button variant="outline" label="Back" onPress={back} />
      </FormScreen>
    );
  }

  const places = otherPlaces(stops, stop);
  const typed = name.trim();
  const selected = typed === '' ? places.find((place) => place.placeId === chosen) : undefined;
  // A stop that moves to the place of the stop next to it becomes one stop with it, and nothing
  // remembers that they were two.
  const at = stops.stops.indexOf(stop);
  const joins = [stops.stops[at - 1], stops.stops[at + 1]].filter(
    (next): next is CrawlStop =>
      next !== undefined &&
      (selected ? next.placeId === selected.placeId : isSameName(next.placeName, typed)),
  );
  const checkInId = stop.changeVenueWith;
  // A place is never renamed: its own name typed again, in other capitals too, would be sent
  // as the place the stop is at already and change nothing.
  const isItsOwn = selected === undefined && isSameName(stop.placeName, typed);

  const onChange = async () => {
    if (sending.current || checkInId === null || isItsOwn || id === undefined) return;
    const place = selected ? { placeId: selected.placeId } : { name: typed };
    sending.current = true;
    setBusy(true);
    setSaid(null);
    try {
      const line = venueLine(
        // The crawl's ID as its row has it, not as the address spells it.
        await changeVenue(appData, database, { crawlId: id, checkInId, place }),
      );
      if (line !== null) {
        setSaid(line);
      } else if (isOpen.current) {
        // Done, and the Stop screen beneath shows it. The screen is on its way out and stays
        // busy: a press that lands before it is gone must not change the venue again.
        back();
        return;
      }
    } catch (error) {
      setSaid(`Could not change the venue: ${messageOf(error)}`);
    }
    sending.current = false;
    setBusy(false);
  };

  return (
    <FormScreen pinBottom>
      {title}
      <Text accessibilityRole="header" style={styles.place}>
        {`Where was the crew, if not at ${stop.placeName}?`}
      </Text>
      <Text variant="muted" style={styles.under}>
        The whole stop moves: everyone who checked in here goes with it. A new name keeps the pin.
      </Text>
      {places.map((place) => (
        <OptionRow
          key={place.placeId}
          selected={selected?.placeId === place.placeId}
          disabled={busy}
          onPress={() => {
            setChosen(place.placeId);
            setName('');
          }}
          title={place.name}
        />
      ))}
      <TextField
        label={places.length === 0 ? 'The right name' : 'Or another name'}
        placeholder="Name of the place"
        accessibilityLabel="Name of the place"
        value={name}
        onChangeText={setName}
        maxLength={PLACE_NAME_MAX_LENGTH}
        editable={!busy}
        returnKeyType="done"
      />
      {isItsOwn && (
        <Text testID="venue-own" variant="muted" style={styles.small}>
          {`The stop is at ${stop.placeName} already. A place keeps its name as it was first written: to change it, type a name that differs by more than its capitals.`}
        </Text>
      )}
      {joins.length > 0 && (
        <Text testID="venue-joins" variant="muted" style={styles.small}>
          {joins.length === 2
            ? `The crew's stops before and after this one are at ${joins[0]!.placeName}: the three become one stop, and that cannot be undone.`
            : `The crew's ${joins[0] === stops.stops[at - 1] ? 'stop before' : 'next stop after'} this one is at ${joins[0]!.placeName}: the two become one stop, and that cannot be undone.`}
        </Text>
      )}
      {said !== null && (
        <Text testID="venue-said" variant="muted">
          {said}
        </Text>
      )}
      <View style={styles.fill} />
      {offline && (
        <Text testID="venue-needs-connection" variant="muted" style={styles.small}>
          {NEEDS_CONNECTION}
        </Text>
      )}
      <Button
        label={busy ? 'Changing...' : 'Change venue'}
        icon={Check}
        disabled={
          busy || offline || isItsOwn || (selected === undefined && !isValidPlaceName(name))
        }
        onPress={() => void onChange()}
      />
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  blank: { flex: 1, backgroundColor: colors.background },
  fill: { flex: 1, minWidth: 0 },
  place: { fontFamily: fonts.display, fontSize: 19 },
  under: { marginTop: -4 },
  spread: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  times: { marginTop: 6 },
  person: { paddingVertical: 12, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  nobody: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  name: { fontFamily: fonts.bodySemibold, fontSize: 14.5 },
  muted: { color: colors.mutedForeground },
  sub: { flexShrink: 1, fontFamily: fonts.body, fontSize: 12.5, color: colors.mutedForeground },
  small: { fontSize: 12.5 },
  question: { gap: 8 },
});
