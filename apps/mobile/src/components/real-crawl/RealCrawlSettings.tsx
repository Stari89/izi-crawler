import { Redirect, Stack } from 'expo-router';
import { Flag, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';

import { CardRows } from '@/components/CardRows';
import { FormScreen } from '@/components/FormScreen';
import { NotFound } from '@/components/NotFound';
import { ActionRow } from '@/components/SettingsRows';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import type { EndCrawlOutcome } from '@/data/app/app-data';
import { useAppData } from '@/data/app/AppDataProvider';
import { crawlTitle, useCrawl } from '@/data/crawls';
import { useDatabase } from '@/data/DatabaseProvider';
import { useMe } from '@/data/me';
import { useOffline } from '@/data/online';
import { CannotDiscardError, discard } from '@/data/outbox/outbox';
import { resetToHome } from '@/navigation/go-home';
import { colors, fonts } from '@/theme/tokens';

import { useCrawlHref, useEndedExit } from './use-ended-exit';

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// What the screen says when the crawl did not end.
const NOT_ENDED: Record<Exclude<EndCrawlOutcome, 'ended'>, string> = {
  unreached: 'Could not reach the server. Try again when you are back online.',
  'not-admin': 'Only an admin can end the crawl.',
  'not-found': 'The server no longer has this crawl.',
  failed: 'The server could not end the crawl. Try again.',
  off: 'The crawl cannot be ended here: this device is not syncing.',
};

type Ending = 'idle' | 'asking' | 'ending';

// Crawl settings of a crawl from the device's database: the name, which cannot be changed yet,
// and one action in "The crawl". A crawl whose start has not been sent has "Discard", which
// needs no connection; one the server has gets "End the crawl", for an admin, which needs one.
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

  const blank = <View style={{ flex: 1, backgroundColor: colors.background }} />;
  if (data === undefined) return blank;
  // The discarded crawl is gone a moment before this screen is.
  if (data === null) return isLeaving ? blank : <NotFound what="Crawl" />;
  const { crawl, members } = data;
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

  return (
    <FormScreen>
      <Stack.Screen options={{ title: 'Crawl settings' }} />
      <TextField
        label="Name"
        accessibilityLabel="Name"
        value={crawlTitle(crawl)}
        editable={false}
      />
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
