import { PLACE_NAME_MAX_LENGTH } from '@izi-crawler/shared';
import {
  Redirect,
  router,
  Stack,
  useGlobalSearchParams,
  useIsFocused,
  type Href,
} from 'expo-router';
import { Check, MapPin } from 'lucide-react-native';
import type * as React from 'react';
import { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';

import { FormScreen } from '@/components/FormScreen';
import { DatabaseChangingError } from '@/data/app/switching-database';
import { NotFound } from '@/components/NotFound';
import { OptionRow } from '@/components/OptionRow';
import { Button } from '@/components/ui/button';
import { GradientIcon } from '@/components/ui/gradient-icon';
import { GradientText } from '@/components/ui/gradient-text';
import { Pill } from '@/components/ui/pill';
import { Text } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import {
  checkIn,
  type CheckInPlace,
  hasPlaceNamed,
  isValidPlaceName,
  NotInCrawlError,
} from '@/data/check-ins';
import { isIn, useCrawl } from '@/data/crawls';
import { useDatabase } from '@/data/DatabaseProvider';
import { placesToCheckIn, useStops } from '@/data/stops';
import { useLivePull } from '@/data/sync/use-live-pull';
import { type LocationPermission, locationPermission, readLocationOnce } from '@/lib/location';
import { webKeyActivation } from '@/theme/platform';
import { colors, fonts } from '@/theme/tokens';

import { useCrawlHref, useEndedExit } from './use-ended-exit';

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// The crawl of a screen that checks in: what every screen of a crawl that is on does first.
// `leave` goes to the crawl's Stops tab, where the new stop shows.
export function useCheckInCrawl(crawlId: string) {
  const data = useCrawl(crawlId);
  const endedExit = useEndedExit(data === null ? null : data?.crawl);
  const pastHref = useCrawlHref(crawlId, 'past');
  const stopsHref = useCrawlHref(crawlId, 'stops');
  useLivePull(data != null && isIn(data.crawl));
  const blank = <View style={{ flex: 1, backgroundColor: colors.background }} />;
  // What the screen shows in place of itself, if anything.
  let instead: React.ReactNode = null;
  if (data === undefined || endedExit === 'blank') instead = blank;
  else if (data === null || data.crawl.sendState === 'refused') instead = <NotFound what="Crawl" />;
  else if (endedExit === 'past') instead = <Redirect href={pastHref} />;
  // The crawl's ID as its row has it (an address can spell it otherwise), once it is known.
  return { instead, id: data?.crawl.id, leave: () => router.dismissTo(stopsHref) };
}

// Whether the screen is still the one the person is looking at: it is mounted and on top. An
// answer that comes after they went back must not act for them.
export function useIsOpen() {
  const isFocused = useIsFocused();
  const isOpen = useRef(false);
  useEffect(() => {
    isOpen.current = isFocused;
    return () => {
      isOpen.current = false;
    };
  }, [isFocused]);
  return isOpen;
}

// Writes the check-in on the device and leaves for the Stops tab. It needs no connection.
function useCheckIn(crawlId: string, leave: () => void) {
  const database = useDatabase();
  const [busy, setBusy] = useState(false);
  // The same, known at once: two presses can come before the render that turns the button off.
  const sending = useRef(false);
  const [said, setSaid] = useState<string | null>(null);
  const isOpen = useIsOpen();
  // `place` is asked for after the press, so that a location is read only then. Null: the
  // person went away meanwhile, and nothing is written.
  const run = async (place: () => Promise<CheckInPlace | null>) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setSaid(null);
    try {
      const where = await place();
      if (where !== null && isOpen.current) {
        await checkIn(database, { crawlId, place: where });
        if (isOpen.current) {
          // The screen is on its way out and stays busy: a press that lands before it is gone
          // must not check in a second time.
          leave();
          return;
        }
      }
    } catch (error) {
      // The crawl closed at this moment: the screen is leaving with it.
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
  return { busy, said, run, database };
}

const DENIED = 'The app may not read your location, so the place is saved without a pin.';

// A place that is not listed: its name, and a pin where the person stands, read from the
// device after the press and never before. With no location the place is saved without a pin.
function NewPlace({
  crawlId,
  leave,
  label,
}: {
  // What the name field is called: the question it answers where it stands.
  label: string;
  crawlId: string;
  leave: () => void;
}) {
  const [name, setName] = useState('');
  const { busy, said, run, database } = useCheckIn(crawlId, leave);
  const [permission, setPermission] = useState<LocationPermission | null>(null);
  useEffect(() => {
    let cancelled = false;
    // Reads what the app may do now. It asks for nothing.
    void locationPermission().then((value) => {
      if (!cancelled) setPermission(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const onCheckIn = () =>
    run(async () => {
      const typed = name.trim();
      // A name the crawl has a place for makes no new place, so no location is read for it.
      if (await hasPlaceNamed(database, crawlId, typed)) return { name: typed, position: null };
      const reading = await readLocationOnce();
      return {
        name: typed,
        position: reading.found
          ? { lat: reading.lat, lng: reading.lng, accuracyM: reading.accuracyM }
          : null,
      };
    });

  return (
    <>
      <TextField
        label={label}
        placeholder="Name of the place"
        accessibilityLabel="Name of the place"
        value={name}
        onChangeText={setName}
        maxLength={PLACE_NAME_MAX_LENGTH}
        editable={!busy}
        returnKeyType="done"
      />
      <Text variant="muted" style={{ fontSize: 12.5, marginTop: -4 }}>
        {permission === 'denied' ? DENIED : 'The pin goes where you are standing.'}
      </Text>
      {said !== null && (
        <Text testID="check-in-said" variant="muted">
          {said}
        </Text>
      )}
      <View style={{ flex: 1 }} />
      <Button
        label={busy ? 'Finding where you are...' : 'Check in here'}
        icon={Check}
        disabled={busy || !isValidPlaceName(name)}
        onPress={() => void onCheckIn()}
      />
    </>
  );
}

// "Check in" of a crawl from the device's database: the places the crawl has been at, the one
// the crew is at first, and "Somewhere else" for a place that is not listed. Checking in moves
// the whole crew; at the place the crew is at it only adds this person ("I'm here too").
export function RealCheckIn({ crawlId }: { crawlId: string }) {
  const { instead, leave } = useCheckInCrawl(crawlId);
  const stops = useStops(crawlId);
  const { busy, said, run } = useCheckIn(crawlId, leave);
  // What the person chose. Undefined until they choose: the place the crew is at is then the
  // choice, unless they are there already.
  const [chosen, setChosen] = useState<string>();
  // How the list was when it was first drawn, for this crawl in this database: a route opened
  // by its address in a running app (Screenshots) reuses the screen for another fixture.
  const [opened, setOpened] = useState<{ of: string; empty: boolean; crewAt: string | null }>();
  const { fixture } = useGlobalSearchParams<{ fixture?: string }>();

  if (instead !== null) return instead;
  const header = (
    <>
      <Stack.Screen options={{ title: 'Check in' }} />
      <Text accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: 19 }}>
        Where is the crew?
      </Text>
      <Text variant="muted" style={{ marginTop: -4 }}>
        Checking in moves the whole crew.
      </Text>
    </>
  );
  if (stops === undefined) return <FormScreen pinBottom>{header}</FormScreen>;
  const places = placesToCheckIn(stops);
  // A crawl that has been nowhere has no list: the name field is here at once. It stays for as
  // long as the screen is open, also when someone else's first check-in arrives meanwhile: the
  // name being typed must not go, and the button under the finger must not become another.
  const of = `${crawlId} ${typeof fixture === 'string' ? fixture : ''}`;
  const crewIsAt = places.find((place) => place.isCurrent && !place.iAmHere)?.placeId ?? null;
  const asOpened =
    opened?.of === of ? opened : { of, empty: places.length === 0, crewAt: crewIsAt };
  if (asOpened !== opened) setOpened(asOpened);
  // A list that lost its last place (the only check-in was undone) is the name field again.
  if (asOpened.empty || places.length === 0) {
    return (
      <FormScreen pinBottom>
        {header}
        <NewPlace label="The first stop" crawlId={crawlId} leave={leave} />
      </FormScreen>
    );
  }

  // What is selected before the person chooses is the crew's stop as it was when the list was
  // first drawn. It does not follow the crew after that: a check-in that arrives while the
  // screen is open must not move the selection under the finger.
  const wanted = chosen ?? asOpened.crewAt;
  const selected = places.find((place) => !place.iAmHere && place.placeId === wanted);
  const pickPlace: Href = {
    pathname: '/pick-place',
    params: { crawlId, ...(typeof fixture === 'string' ? { fixture } : {}) },
  };
  const somewhereElse = () => router.push(pickPlace);
  return (
    <FormScreen pinBottom>
      {header}
      {places.map((place) => {
        const note = place.iAmHere ? 'You are here' : place.isCurrent ? 'crew is here' : undefined;
        return (
          <OptionRow
            key={place.placeId}
            selected={selected?.placeId === place.placeId}
            disabled={place.iAmHere || busy}
            onPress={() => setChosen(place.placeId)}
            title={place.name}
            accessibilityLabel={note ? `${place.name}, ${note}` : place.name}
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
      {said !== null && (
        <Text testID="check-in-said" variant="muted">
          {said}
        </Text>
      )}
      <View style={{ flex: 1 }} />
      <Button
        label={selected?.isCurrent ? "I'm here too" : 'Check in'}
        icon={Check}
        disabled={busy || selected === undefined}
        onPress={() => void run(async () => (selected ? { placeId: selected.placeId } : null))}
      />
    </FormScreen>
  );
}

// "Pick a place" for a crawl from the device's database. Until venue search is built it has no
// search field and no "Nearby": only a place the person names.
export function RealPickPlace({ crawlId }: { crawlId: string }) {
  const { instead, leave } = useCheckInCrawl(crawlId);
  if (instead !== null) return instead;
  return (
    <FormScreen pinBottom>
      <Stack.Screen options={{ title: 'Pick a place' }} />
      <NewPlace label="Not listed?" crawlId={crawlId} leave={leave} />
    </FormScreen>
  );
}
