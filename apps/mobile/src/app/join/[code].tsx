import { parseInviteCode } from '@izi-crawler/shared';
import { Stack, useCanGoBack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { appInviteLink } from '@/api/invite-link';
import { FormScreen } from '@/components/FormScreen';
import { InviteCard } from '@/components/InviteCard';
import {
  askLine,
  NEEDS_CONNECTION,
  NO_SERVER,
  TOO_MANY_TRIES,
  UNREACHED,
} from '@/components/join-lines';
import { NAME_RULE, NameField } from '@/components/NameField';
import { NotFound } from '@/components/NotFound';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { LinkLine } from '@/components/ui/link-line';
import { Skeleton } from '@/components/ui/skeleton';
import { Text } from '@/components/ui/text';
import { useAppData } from '@/data/app/AppDataProvider';
import { activeCrawl, crawlTitle, useCrawls } from '@/data/crawls';
import { useDatabase } from '@/data/DatabaseProvider';
import { askToJoin, useMyJoinRequest } from '@/data/join-requests';
import { isValidName, setName, useMe } from '@/data/me';
import { useOffline } from '@/data/online';
import { useInviteLookUp } from '@/data/use-invite-look-up';
import { resetToHome } from '@/navigation/go-home';
import { noteInvitePress, wasInvitePressed } from '@/navigation/invite-press';
import { openCrawl, openWaiting } from '@/navigation/start-crawl';
import { isWeb } from '@/theme/platform';
import { colors, fonts } from '@/theme/tokens';

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function Title({ children }: { children: string }) {
  return (
    <Text accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: 19 }}>
      {children}
    </Text>
  );
}

// A link opened from outside the app puts this screen alone on the phone's stack, with no Back
// in its title row: this is then the way out for someone who only looked. The browser's title
// row always has a Back (see goBack).
function WayOut() {
  const canGoBack = useCanGoBack();
  if (isWeb || canGoBack) return null;
  return <Button variant="outline" label="Back to Crawls" onPress={resetToHome} />;
}

// The join page: where an invite leads, by its link or by its code typed on "Join a crawl". It
// shows the crawl (its name, who started it, how many are in it), asks for a name when the
// person has none, and sends the request with "Ask to join". Nobody joins from here: someone in
// the crawl lets the person in.
export default function JoinCodeScreen() {
  const params = useLocalSearchParams<{ code: string }>();
  const code = parseInviteCode(typeof params.code === 'string' ? params.code : '');
  const database = useDatabase();
  const appData = useAppData();
  const me = useMe();
  const crawls = useCrawls();
  const request = useMyJoinRequest();
  const offline = useOffline();
  // "Show the crawl" was pressed here, or "Join" on the screen before, by this person.
  const [pressedHere, setPressedHere] = useState(false);
  const isPressed =
    pressedHere || (code !== null && me != null && wasInvitePressed(me.personId, code));
  // Null until the person types. Once they have, the field stays while the name is saved.
  const [typed, setTyped] = useState<string | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  // What asking found out, after the look-up had found the crawl.
  const [turnedOut, setTurnedOut] = useState<'not-found' | 'too-many-tries' | null>(null);

  const isReady = me !== undefined && crawls !== undefined && request !== undefined;
  const active = crawls ? activeCrawl(crawls) : null;
  const waiting = request?.status === 'waiting' ? request : null;
  // The server first hears of a device when it has something to send. Opening a link is not
  // that: a device the server does not know asks only after a press.
  const mayLookUp =
    isReady && active === null && waiting === null && (me?.registered === true || isPressed);
  const { state, again } = useInviteLookUp(code, mayLookUp);

  // The connection is back: what could not be asked is asked again, with no press.
  const wasOffline = useRef(offline);
  useEffect(() => {
    if (wasOffline.current && !offline && state.kind === 'unreached') again();
    wasOffline.current = offline;
  }, [offline, state.kind, again]);

  const blank = <View style={{ flex: 1, backgroundColor: colors.background }} />;
  if (code === null) return <NotFound what="Crawl" />;
  if (!isReady) return blank;

  const header = (title = 'Join a crawl') => <Stack.Screen options={{ title }} />;

  if (active) {
    return (
      <FormScreen>
        {header()}
        <Title>You are in a crawl</Title>
        <Text variant="muted">A person is in one crawl at a time.</Text>
        <Button label="Back to crawl" onPress={() => openCrawl(active.id)} />
      </FormScreen>
    );
  }

  if (waiting) {
    const isThisOne = waiting.code === code;
    const card = {
      name: waiting.crawlName,
      startedAt: waiting.crawlStartedAt,
      startedByName: waiting.startedByName,
      memberCount: waiting.memberCount,
    };
    return (
      <FormScreen>
        {header()}
        {isThisOne ? (
          <>
            <InviteCard crawl={card} />
            <Text variant="muted">You asked to join this crawl.</Text>
          </>
        ) : (
          <>
            <Title>{`You asked to join ${crawlTitle(card)}`}</Title>
            <Text variant="muted">Cancel that request before you ask to join another crawl.</Text>
          </>
        )}
        <Button label="See your request" onPress={openWaiting} />
      </FormScreen>
    );
  }

  if (state.kind === 'idle') {
    // A device the server does not know, and an invite that was only opened.
    return (
      <FormScreen>
        {header()}
        <Card>
          <Text variant="label">Invite code</Text>
          <Text
            accessibilityLabel={`Invite code ${code.split('').join(' ')}`}
            style={{
              fontFamily: fonts.label,
              fontSize: 26,
              letterSpacing: 6,
              textAlign: 'center',
              paddingLeft: 6,
              marginVertical: 14,
            }}
          >
            {code}
          </Text>
        </Card>
        <Button
          label="Show the crawl"
          disabled={offline}
          onPress={() => {
            if (me) noteInvitePress(me.personId, code);
            setPressedHere(true);
          }}
        />
        <Text variant="muted" style={{ fontSize: 12.5 }}>
          {offline
            ? NEEDS_CONNECTION
            : 'Nothing has been sent yet. This asks the server which crawl has the code.'}
        </Text>
        <WayOut />
      </FormScreen>
    );
  }

  if (state.kind === 'looking') {
    return (
      <FormScreen>
        {header()}
        <Card className="gap-3" testID="invite-skeleton">
          <Skeleton shape="line" width={90} />
          <Skeleton shape="title" width="70%" />
          <Skeleton shape="line" width="55%" />
        </Card>
        <Skeleton shape="button" />
      </FormScreen>
    );
  }

  const found = state.kind === 'found' ? state.crawl : null;
  // Asking said so: the code stays not found, and there is nothing more to try with it.
  if (turnedOut === 'not-found') return <NotFound what="Crawl" />;

  if (state.kind === 'not-found' && turnedOut === null) {
    // The look-up answers someone who was removed from the crawl as it answers a wrong code, and
    // they may still ask to join again. The page cannot tell the two apart, so it offers the ask
    // for every code that was not found; for a wrong code the server's answer is "not found"
    // again, which counts as one more wrong try and takes the offer away.
    const onAskAnyway = async () => {
      if (isAsking || offline) return;
      setIsAsking(true);
      setSaid(null);
      try {
        const outcome = await askToJoin(appData, database, code);
        if (outcome === 'asked') {
          openWaiting();
          return;
        }
        if (outcome === 'not-found' || outcome === 'too-many-tries') setTurnedOut(outcome);
        else setSaid(askLine(outcome));
      } catch (error) {
        setSaid(`Could not ask to join: ${message(error)}`);
      }
      setIsAsking(false);
    };
    return (
      <NotFound what="Crawl">
        <View style={{ alignSelf: 'stretch', gap: 12, marginTop: 8 }}>
          <Text variant="muted" style={{ textAlign: 'center' }}>
            If you were removed from this crawl, you can still ask to join again. An admin answers.
          </Text>
          <Button
            variant="outline"
            label="Ask to join anyway"
            disabled={isAsking || offline}
            onPress={() => void onAskAnyway()}
          />
          {offline && (
            <Text variant="muted" style={{ textAlign: 'center', fontSize: 12.5 }}>
              {NEEDS_CONNECTION}
            </Text>
          )}
          {said !== null && (
            <Text variant="muted" style={{ textAlign: 'center' }}>
              {said}
            </Text>
          )}
        </View>
      </NotFound>
    );
  }

  if (found === null || turnedOut === 'too-many-tries') {
    const isTooMany = state.kind === 'too-many-tries' || turnedOut === 'too-many-tries';
    const isUnreached = state.kind === 'unreached';
    return (
      <FormScreen>
        {header()}
        <Title>
          {isTooMany
            ? 'Too many tries'
            : isUnreached
              ? NEEDS_CONNECTION
              : 'Could not look the code up'}
        </Title>
        <Text variant="muted">
          {isTooMany
            ? TOO_MANY_TRIES
            : isUnreached
              ? UNREACHED
              : state.kind === 'off'
                ? NO_SERVER
                : 'The server did not take the question.'}
        </Text>
        {isTooMany || state.kind === 'off' ? (
          <Button variant="outline" label="Back to Crawls" onPress={resetToHome} />
        ) : (
          <>
            <Button variant="outline" label="Try again" onPress={again} />
            <WayOut />
          </>
        )}
      </FormScreen>
    );
  }

  const storedName = me?.name ?? null;
  const asksName = typed !== null || storedName === null;
  const name = typed ?? '';
  const canAsk = !isAsking && !offline && (!asksName || isValidName(name));

  const onAsk = async () => {
    if (!canAsk) return;
    setIsAsking(true);
    setSaid(null);
    try {
      // The name is written on the device; asking sends it first.
      if (asksName && name.trim() !== storedName) await setName(database, name);
      const outcome = await askToJoin(appData, database, code);
      if (outcome === 'asked') {
        openWaiting();
        return;
      }
      if (outcome === 'not-found' || outcome === 'too-many-tries') setTurnedOut(outcome);
      else setSaid(askLine(outcome));
    } catch (error) {
      setSaid(`Could not ask to join: ${message(error)}`);
    }
    setIsAsking(false);
  };

  return (
    <FormScreen>
      {header(asksName ? 'Who are you?' : 'Join the crawl')}
      <InviteCard crawl={found} />
      {asksName && (
        <>
          <NameField value={name} onChangeText={setTyped} onSubmitEditing={() => void onAsk()} />
          {name.trim().length > 40 && (
            <Text variant="muted" style={{ fontSize: 12.5 }}>
              {NAME_RULE}
            </Text>
          )}
        </>
      )}
      <Button label="Ask to join" disabled={!canAsk} onPress={() => void onAsk()} />
      <Text variant="muted" style={{ textAlign: 'center' }}>
        {offline
          ? NEEDS_CONNECTION
          : asksName
            ? 'Someone in the crawl lets you in.'
            : `You'll ask as ${storedName}. Someone in the crawl lets you in.`}
      </Text>
      {said !== null && <Text variant="muted">{said}</Text>}
      <WayOut />
      {isWeb && (
        // The browser cannot tell whether the app is installed: the link does nothing without it.
        <LinkLine
          muted
          prefix="Have the app?"
          label="Open it there"
          onPress={() => {
            window.location.href = appInviteLink(code);
          }}
        />
      )}
    </FormScreen>
  );
}
