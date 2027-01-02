import { Stack } from 'expo-router';
import { Beer, Play, RefreshCw, Square, User } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';

import { FormScreen } from '@/components/FormScreen';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { useCrawls } from '@/data/crawls';
import type { SyncOff } from '@/data/app/app-data';
import { useAppData, useAppDataState } from '@/data/app/AppDataProvider';
import { useDatabase } from '@/data/DatabaseProvider';
import { useMe } from '@/data/me';
import { useOffline } from '@/data/online';
import { crawlOf } from '@/data/outbox/entries';
import { discard, useOutbox } from '@/data/outbox/outbox';
import { useLastSyncAt } from '@/data/sync/last-ok';
import {
  setTesterName,
  startDevCrawl,
  useIdentity,
  useStoredSyncState,
} from '@/data/sync/dev-sync';
import { type SyncRunner, useSyncStatus } from '@/data/sync/runner';
import { fonts } from '@/theme/tokens';

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function stateText(state: 'sent' | 'waiting' | 'refused', reason: string | null): string {
  return state === 'refused' ? `refused: ${reason ?? 'no reason given'}` : state;
}

function Line({ children }: { children: string }) {
  return <Text style={{ fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>{children}</Text>;
}

function IdentityLine() {
  const identity = useIdentity();
  if (identity === undefined) return <Line>Identity: -</Line>;
  if (identity === null) return <Line>Identity: None yet</Line>;
  const registered = identity.registered ? 'registered' : 'not registered';
  return <Line>{`Identity: ${identity.deviceId.slice(0, 8)}, ${registered}`}</Line>;
}

function RunningSyncLine({ runner }: { runner: SyncRunner }) {
  const status = useSyncStatus(runner);
  if (status.kind === 'stopped') return <Line>{`Sync: stopped: ${status.reason}`}</Line>;
  return (
    <Line>{`Sync: ${status.kind === 'waiting-to-retry' ? 'waiting to retry' : status.kind}`}</Line>
  );
}

function NameLine() {
  const me = useMe();
  if (me === undefined) return <Line>Name: -</Line>;
  // No name and nothing sent: there is no state to show.
  if (me === null || (me.name === null && me.sendState === 'sent')) return <Line>Name: None</Line>;
  return <Line>{`Name: ${me.name ?? 'None'} (${stateText(me.sendState, me.refusalReason)})`}</Line>;
}

function Crawls() {
  const crawls = useCrawls();
  const stored = useStoredSyncState();
  return (
    <>
      <Text variant="label">Crawls</Text>
      {crawls?.length === 0 && <Text variant="muted">No crawls</Text>}
      {crawls?.map((crawl) => (
        <Card key={crawl.id}>
          <Line>{`${crawl.startedAt} (${stateText(crawl.sendState, crawl.refusalReason)})`}</Line>
          {crawl.endedAt !== null && <Line>{`Ended ${crawl.endedAt}`}</Line>}
          {crawl.leftAt !== null && <Line>{`Left ${crawl.leftAt}`}</Line>}
          {stored && (
            <>
              <Line>{`Details: ${stored.details.get(crawl.id) ?? 'none'}`}</Line>
              <Line>{`Requests to join held: ${stored.requests.get(crawl.id) ?? 'none'}`}</Line>
              <Line>{`Held: ${stored.stops.get(crawl.id) ?? '0 places, 0 check-ins'}`}</Line>
              <Line>{`Feed position: ${stored.positions.get(crawl.id) ?? 'none'}`}</Line>
            </>
          )}
        </Card>
      ))}
      {stored && stored.removals.length > 0 && (
        <Card>
          <Line>Removed from:</Line>
          {stored.removals.map((removal) => (
            <Line key={removal}>{removal}</Line>
          ))}
        </Card>
      )}
    </>
  );
}

function Outbox({ onDiscard }: { onDiscard: (actionId: string) => void }) {
  const entries = useOutbox();
  return (
    <>
      <Text variant="label">Outbox</Text>
      {entries?.length === 0 && <Text variant="muted">Nothing waiting</Text>}
      {entries?.map((entry) => (
        <Card key={entry.id}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Line>{`${entry.type}: ${stateText(entry.status, entry.refusalReason)}`}</Line>
              {crawlOf(entry.action) !== null && (
                <Line>{`Crawl ${crawlOf(entry.action)!.slice(0, 8)}`}</Line>
              )}
            </View>
            <Button
              variant="outline"
              size="sm"
              label="Discard"
              onPress={() => onDiscard(entry.id)}
            />
          </View>
        </Card>
      ))}
    </>
  );
}

// When a sync cycle last pushed and pulled with no failure: what "as of" on the crew strip
// shows with no connection.
function LastSyncLine() {
  const lastSyncAt = useLastSyncAt();
  if (lastSyncAt === undefined) return null;
  return <Line>{`Last sync that ended well: ${lastSyncAt ?? 'never'}`}</Line>;
}

const SYNC_OFF: Record<SyncOff, string> = {
  fixture: 'off: a fixture never syncs',
  'no-api-url': 'off: API URL not configured',
  'key-missing': "off: the device's key is missing",
  'delete-pending': 'off: a deletion is not finished',
  paused: 'stopped here',
  quiet: 'quiet: not registered and nothing to send',
};

// The app's own database and its own sync, as the root holds them: this screen starts nothing
// by being opened.
export default function SyncScreen() {
  const database = useDatabase();
  const appData = useAppData();
  const data = useAppDataState();
  const offline = useOffline();
  const [error, setError] = useState<string | null>(null);
  const runner = data.kind === 'open' ? data.runner : null;
  const syncOff = data.kind === 'open' ? data.syncOff : null;
  // A fixture, a missing key and an unfinished deletion keep the sync off whatever is pressed.
  const canStart = runner === null && (syncOff === 'paused' || syncOff === 'quiet');

  // Every press goes through here: what it throws shows as a line.
  const act = async (action: () => void | Promise<void>) => {
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(messageOf(e));
    }
  };

  return (
    <FormScreen>
      <Stack.Screen options={{ title: 'Sync' }} />
      <Card>
        <View style={{ gap: 6 }}>
          <IdentityLine />
          <Line>{offline ? 'Offline' : 'Online'}</Line>
          {runner ? (
            <RunningSyncLine runner={runner} />
          ) : (
            <Line>{`Sync: ${syncOff === null ? '-' : SYNC_OFF[syncOff]}`}</Line>
          )}
          <LastSyncLine />
          <NameLine />
        </View>
      </Card>
      {error !== null && <Text variant="muted">{error}</Text>}
      <Button
        variant="outline"
        label={runner ? 'Stop the sync' : 'Start the sync'}
        icon={runner ? Square : Play}
        disabled={runner === null && !canStart}
        onPress={() => void act(runner ? appData.pauseSync : appData.startSyncNow)}
      />
      <Button
        variant="outline"
        label="Sync now"
        icon={RefreshCw}
        disabled={runner === null}
        onPress={() => void act(appData.requestSync)}
      />
      <Button
        variant="outline"
        label="Set the name"
        icon={User}
        onPress={() => void act(() => setTesterName(database))}
      />
      <Button
        variant="outline"
        label="Start a crawl"
        icon={Beer}
        onPress={() => void act(() => startDevCrawl(database))}
      />
      <Crawls />
      <Outbox onDiscard={(actionId) => void act(() => discard(database, actionId))} />
    </FormScreen>
  );
}
