import { Redirect, Stack } from 'expo-router';
import { Flag, Trash2 } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { CardRows } from '@/components/CardRows';
import { FormScreen } from '@/components/FormScreen';
import { NotFound } from '@/components/NotFound';
import { OptionRow } from '@/components/OptionRow';
import { ActionRow } from '@/components/SettingsRows';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import type { EndCrawlOutcome } from '@/data/app/app-data';
import { useAppData } from '@/data/app/AppDataProvider';
import { saveCrawlSettings, type SaveCrawlSettingsOutcome } from '@/data/crawl-settings';
import { type Crawl, type CrawlDetails, crawlTitle, useCrawl } from '@/data/crawls';
import { useDatabase } from '@/data/DatabaseProvider';
import { useMe } from '@/data/me';
import { useOffline } from '@/data/online';
import { CannotDiscardError, discard } from '@/data/outbox/outbox';
import { useLivePull } from '@/data/sync/use-live-pull';
import { resetToHome } from '@/navigation/go-home';
import { colors, fonts } from '@/theme/tokens';

import { useCrawlHref, useEndedExit } from './use-ended-exit';

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// What the screen says when the crawl did not end.
const NOT_ENDED: Record<Exclude<EndCrawlOutcome, 'ended'>, string> = {
  unreached: 'Could not reach the server. Try again when you are back online.',
  'not-admin': 'Only an admin can end the crawl.',
  'not-found': 'The server no longer has this crawl.',
  'try-again': 'The crawl changed at the same moment. Try again.',
  failed: 'The server could not end the crawl. Try again.',
  off: 'The crawl cannot be ended here: this device is not syncing.',
};

// What the screen says when a setting was not saved, or was and does not show yet.
const NOT_SAVED: Record<Exclude<SaveCrawlSettingsOutcome, 'saved'>, string> = {
  'saved-unseen': 'Saved. It shows here after the next sync.',
  unreached: 'Could not reach the server. Try again when you are back online.',
  'bad-name': 'That name cannot be used. A crawl name has up to 40 characters.',
  'not-admin': 'Only an admin can change these.',
  'not-found': 'The server no longer has this crawl.',
  ended: 'The crawl has ended.',
  'try-again': 'The crawl changed at the same moment. Try again.',
  failed: 'The server could not save it. Try again.',
  off: 'It cannot be changed here: this device is not syncing.',
};

const LETS_IN_OPTIONS = [
  { value: 'admins', title: 'Only admins' },
  { value: 'members', title: 'Any member' },
] as const;

type Ending = 'idle' | 'asking' | 'ending';

// Why the name and "Who lets people in" cannot be changed here, if they cannot.
type Locked = null | 'not-admin' | 'needs-connection' | 'no-details';

// The name and "Who lets people in". Both need a connection, and the device writes neither
// itself: a change is asked of the server, and the sync that follows brings it.
function SharedSettings({
  crawl,
  details,
  locked,
  onSaid,
}: {
  crawl: Crawl;
  details: CrawlDetails | null;
  locked: Locked;
  onSaid: (said: string | null) => void;
}) {
  const appData = useAppData();
  // What is typed and not saved yet. Null: the field shows the crawl's own name.
  const [draft, setDraft] = useState<string | null>(null);
  // The option that was pressed, until the server has answered.
  const [choosing, setChoosing] = useState<CrawlDetails['letsIn'] | null>(null);
  const isLocked = locked !== null;
  const letsIn = choosing ?? details?.letsIn ?? 'admins';
  const isChanged = draft !== null && draft.trim() !== (crawl.name ?? '');

  // The name the server was last asked to take: on its way, or tried and not taken. It is not
  // asked again by itself: Done also blurs the field, leaving the screen follows a blur, and a
  // name the server did not take must not be sent later, over a newer one, with nobody asking.
  const asked = useRef<string | null>(null);
  // How many saves are on their way: a second one can start before the first has ended.
  const saving = useRef(0);

  const saveName = async (typed: string) => {
    asked.current = typed.trim();
    saving.current += 1;
    onSaid(null);
    try {
      const outcome = await saveCrawlSettings(appData, crawl.id, { name: typed });
      // The server has it: the field shows the crawl's name again, which the sync brings.
      // Otherwise what was typed stays, to be tried again by leaving the field once more.
      if (outcome === 'saved' || outcome === 'saved-unseen') {
        setDraft((now) => (now === typed ? null : now));
        // Taken: typing the same name again later, over a newer one, is a new change.
        if (asked.current === typed.trim()) asked.current = null;
      }
      if (outcome !== 'saved') onSaid(NOT_SAVED[outcome]);
    } catch (error) {
      onSaid(`Could not save the name: ${messageOf(error)}`);
    }
    saving.current -= 1;
  };

  const onLeaveName = () => {
    if (draft === null) return;
    if (saving.current > 0 && asked.current === draft.trim()) return;
    if (isChanged && !isLocked) void saveName(draft);
    else setDraft(null);
  };

  // Leaving the screen with the keyboard still up does not blur the field on the phones: a
  // name that was typed is saved then too, as on Profile. Only when the screen itself goes.
  const unsaved = useRef<string | null>(null);
  useEffect(() => {
    unsaved.current = isChanged && !isLocked ? draft : null;
  });
  useEffect(
    () => () => {
      const left = unsaved.current;
      if (left === null || left.trim() === asked.current) return;
      void saveCrawlSettings(appData, crawl.id, { name: left }).catch(() => undefined);
    },
    [appData, crawl.id],
  );

  const choose = async (value: CrawlDetails['letsIn']) => {
    if (choosing !== null || value === letsIn) return;
    setChoosing(value);
    onSaid(null);
    try {
      const outcome = await saveCrawlSettings(appData, crawl.id, { letsIn: value });
      if (outcome !== 'saved') onSaid(NOT_SAVED[outcome]);
    } catch (error) {
      onSaid(`Could not save it: ${messageOf(error)}`);
    }
    setChoosing(null);
  };

  return (
    <>
      {isLocked ? (
        <TextField
          label="Name"
          accessibilityLabel="Name"
          value={crawlTitle(crawl)}
          editable={false}
        />
      ) : (
        <TextField
          label="Name"
          accessibilityLabel="Name"
          value={draft ?? crawl.name ?? ''}
          // With no name of its own the crawl shows the one made from its start.
          placeholder={crawlTitle({ name: null, startedAt: crawl.startedAt })}
          maxLength={40}
          autoCapitalize="sentences"
          returnKeyType="done"
          onChangeText={setDraft}
          onBlur={onLeaveName}
          onSubmitEditing={onLeaveName}
        />
      )}
      <Text variant="label" style={{ marginTop: 6 }}>
        Who lets people in
      </Text>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Who lets people in"
        style={{ gap: 8 }}
      >
        {LETS_IN_OPTIONS.map(({ value, title }) => (
          <OptionRow
            key={value}
            title={title}
            selected={letsIn === value}
            disabled={isLocked || choosing !== null}
            onPress={() => void choose(value)}
          />
        ))}
      </View>
      <Text variant="muted" style={{ fontSize: 12.5 }}>
        Someone who was removed can only be let back in by an admin.
      </Text>
      {/* One line for the name and the options: both are off for the same reason. */}
      {locked === 'needs-connection' && (
        <Text testID="settings-need-connection" variant="muted" style={{ fontSize: 12.5 }}>
          The name and who lets people in need a connection.
        </Text>
      )}
      {locked === 'no-details' && (
        <Text variant="muted" style={{ fontSize: 12.5 }}>
          Getting what is set...
        </Text>
      )}
      {locked === 'not-admin' && (
        <Text variant="muted" style={{ fontSize: 12.5 }}>
          Only an admin can change these.
        </Text>
      )}
    </>
  );
}

// Crawl settings of a crawl from the device's database: the name and "Who lets people in", for
// an admin to change and for the others to read, and one action in "The crawl". A crawl whose
// start has not been sent has "Discard", which needs no connection; one the server has gets
// "End the crawl", for an admin, which needs one.
export function RealCrawlSettings({ crawlId }: { crawlId: string }) {
  const database = useDatabase();
  const appData = useAppData();
  const data = useCrawl(crawlId);
  const me = useMe();
  const offline = useOffline();
  // From the press on "Discard" until Crawls has replaced this screen.
  const [isLeaving, setIsLeaving] = useState(false);
  const [ending, setEnding] = useState<Ending>('idle');
  const [said, setSaid] = useState<string | null>(null);
  const endedExit = useEndedExit(data?.crawl);
  const pastHref = useCrawlHref(crawlId, 'past');
  useLivePull(data != null && data.crawl.endedAt === null && data.crawl.sendState !== 'refused');

  const blank = <View style={{ flex: 1, backgroundColor: colors.background }} />;
  if (data === undefined) return blank;
  // The discarded crawl is gone a moment before this screen is.
  if (data === null) return isLeaving ? blank : <NotFound what="Crawl" />;
  const { crawl, members, details } = data;
  if (crawl.sendState === 'refused') return <NotFound what="Crawl" />;
  // An ended crawl has no settings. Ended just now, here or elsewhere: the screen is leaving for
  // Crawls. Opened when it had ended already: its Past crawl.
  if (endedExit === 'blank') return blank;
  if (endedExit === 'past') return <Redirect href={pastHref} />;

  const { startActionId } = crawl;
  const onDiscard = async (actionId: string) => {
    if (isLeaving) return;
    setIsLeaving(true);
    setSaid(null);
    try {
      await discard(database, actionId);
      resetToHome();
    } catch (error) {
      setIsLeaving(false);
      setSaid(
        error instanceof CannotDiscardError
          ? 'The crawl is already on its way to the server and cannot be discarded.'
          : `Could not discard the crawl: ${messageOf(error)}`,
      );
    }
  };

  // The end shows by itself: the crawl's row gets its end time, and this screen leaves.
  const onEnd = async () => {
    if (ending === 'ending') return;
    setEnding('ending');
    setSaid(null);
    try {
      const outcome = await appData.endCrawl(crawlId);
      if (outcome === 'ended') return;
      setSaid(NOT_ENDED[outcome]);
    } catch (error) {
      setSaid(`Could not end the crawl: ${messageOf(error)}`);
    }
    setEnding('idle');
  };

  // Not sent yet: the start still has its outbox entry. A start the server took, whose record
  // has not come back, is still "waiting" and has none: that crawl is on the server.
  const isUnsent = crawl.sendState === 'waiting' && startActionId !== null;
  const isAdmin = members.some((member) => member.personId === me?.personId && member.isAdmin);
  const canEnd = !isUnsent && isAdmin;
  // A crawl the server does not have yet cannot be changed there, and nothing is asked of a
  // server that is not reached. Without its details the device does not know what is set.
  const locked: Locked = !isAdmin
    ? 'not-admin'
    : isUnsent || offline
      ? 'needs-connection'
      : details === null
        ? 'no-details'
        : null;

  return (
    <FormScreen>
      <Stack.Screen options={{ title: 'Crawl settings' }} />
      <SharedSettings crawl={crawl} details={details} locked={locked} onSaid={setSaid} />
      {(isUnsent || canEnd) && (
        <Text variant="label" style={{ marginTop: 6 }}>
          The crawl
        </Text>
      )}
      {isUnsent && startActionId !== null && (
        <CardRows>
          <ActionRow
            plain
            title="Discard"
            note={
              crawl.startOnItsWay
                ? 'A try to send it has gone out. It can be discarded only once the server has answered.'
                : 'Not sent yet. Discarding removes the crawl from this device.'
            }
            icon={<Trash2 size={18} color={colors.mutedForeground} />}
            disabled={isLeaving || crawl.startOnItsWay}
            onPress={() => void onDiscard(startActionId)}
          />
        </CardRows>
      )}
      {canEnd &&
        (ending === 'idle' ? (
          <CardRows>
            <ActionRow
              plain
              title="End the crawl"
              note={offline ? 'Needs a connection' : undefined}
              icon={<Flag size={18} color={colors.mutedForeground} />}
              disabled={offline}
              onPress={() => {
                setSaid(null);
                setEnding('asking');
              }}
            />
          </CardRows>
        ) : (
          <Card>
            <View style={{ gap: 12 }}>
              <Text style={{ fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>End the crawl?</Text>
              <Text variant="muted">
                It ends for everyone and moves to your past crawls. This cannot be undone.
              </Text>
              {offline && (
                <Text variant="muted" style={{ fontSize: 12.5 }}>
                  Needs a connection
                </Text>
              )}
              <Button
                variant="outline"
                label={ending === 'ending' ? 'Ending...' : 'End the crawl'}
                disabled={ending === 'ending' || offline}
                onPress={() => void onEnd()}
              />
              <Button
                variant="ghost"
                label="Cancel"
                disabled={ending === 'ending'}
                onPress={() => setEnding('idle')}
              />
            </View>
          </Card>
        ))}
      {said !== null && <Text variant="muted">{said}</Text>}
    </FormScreen>
  );
}
