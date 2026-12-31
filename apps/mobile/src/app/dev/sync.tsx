import { Stack, useLocalSearchParams } from 'expo-router';
import { Beer, CircleAlert, Play, RefreshCw, Square, User } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { FormScreen } from '@/components/FormScreen';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { LiveDot } from '@/components/ui/pill';
import { Text } from '@/components/ui/text';
import { useCrawls } from '@/data/crawls';
import { DatabaseProvider } from '@/data/DatabaseProvider';
import type { Database } from '@/data/db/types';
import type { KeyStore } from '@/data/identity/key-store';
import { useMe } from '@/data/me';
import { useOffline } from '@/data/online';
import { openAppDatabase } from '@/data/open';
import { discard, useOutbox } from '@/data/outbox/outbox';
import {
  createDevKeyStore,
  setTesterName,
  startDevCrawl,
  startDevSync,
  useIdentity,
} from '@/data/sync/dev-sync';
import { type SyncRunner, useSyncStatus } from '@/data/sync/runner';
import { colors, fonts } from '@/theme/tokens';

type State =
  | { kind: 'opening' }
  | { kind: 'open'; database: Database; keyStore: KeyStore }
  | { kind: 'failed'; message: string };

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
  return (
    <>
      <Text variant="label">Crawls</Text>
      {crawls?.length === 0 && <Text variant="muted">No crawls</Text>}
      {crawls?.map((crawl) => (
        <Card key={crawl.id}>
          <Line>{`${crawl.startedAt} (${stateText(crawl.sendState, crawl.refusalReason)})`}</Line>
        </Card>
      ))}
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

type OpenSyncProps = {
  database: Database;
  keyStore: KeyStore;
  runner: SyncRunner | null;
  onStart: () => void;
  onStop: () => void;
};

function OpenSync({ database, keyStore, runner, onStart, onStop }: OpenSyncProps) {
  const offline = useOffline();
  const [error, setError] = useState<string | null>(null);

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
    <>
      <Card>
        <View style={{ gap: 6 }}>
          <IdentityLine />
          <Line>{offline ? 'Offline' : 'Online'}</Line>
          {runner ? <RunningSyncLine runner={runner} /> : <Line>Sync: not started</Line>}
          <NameLine />
        </View>
      </Card>
      {error !== null && <Text variant="muted">{error}</Text>}
      <Button
        variant="outline"
        label={runner ? 'Stop the sync' : 'Start the sync'}
        icon={runner ? Square : Play}
        onPress={() => void act(runner ? onStop : onStart)}
      />
      <Button
        variant="outline"
        label="Sync now"
        icon={RefreshCw}
        disabled={runner === null}
        onPress={() => void act(() => runner?.requestSync())}
      />
      <Button
        variant="outline"
        label="Set the name"
        icon={User}
        onPress={() => void act(() => setTesterName(database, keyStore))}
      />
      <Button
        variant="outline"
        label="Start a crawl"
        icon={Beer}
        onPress={() => void act(() => startDevCrawl(database, keyStore))}
      />
      <Crawls />
      <Outbox onDiscard={(actionId) => void act(() => discard(database, actionId))} />
    </>
  );
}

// Keyed by the fixture, so another fixture starts again from "Opening".
export default function SyncScreen() {
  const { fixture } = useLocalSearchParams<{ fixture?: string }>();
  const fixtureName = typeof fixture === 'string' ? fixture : null;
  return <SyncView key={fixtureName ?? ''} fixtureName={fixtureName} />;
}

function SyncView({ fixtureName }: { fixtureName: string | null }) {
  const [state, setState] = useState<State>({ kind: 'opening' });
  const [runner, setRunner] = useState<SyncRunner | null>(null);
  // The same runner, for the clean-up and for a second press before the next render.
  const running = useRef<SyncRunner | null>(null);

  const stop = () => {
    running.current?.stop();
    running.current = null;
    setRunner(null);
  };

  useEffect(() => {
    let cancelled = false;
    let opened: Database | null = null;
    const controller = new AbortController();
    void (async () => {
      try {
        const { database, fixture } = await openAppDatabase(fixtureName, {
          signal: controller.signal,
        });
        if (cancelled) {
          await database.close().catch(() => undefined);
          return;
        }
        opened = database;
        setState({ kind: 'open', database, keyStore: createDevKeyStore(fixture) });
      } catch (error) {
        if (!cancelled) setState({ kind: 'failed', message: messageOf(error) });
      }
    })();
    return () => {
      cancelled = true;
      // The runner first: it uses the database.
      running.current?.stop();
      running.current = null;
      // Gives up an opening still in flight, and closes an open database (see Dev → Database).
      controller.abort();
      void opened?.close().catch(() => undefined);
    };
  }, [fixtureName]);

  return (
    <FormScreen>
      <Stack.Screen options={{ title: 'Sync' }} />
      {state.kind === 'open' ? (
        <DatabaseProvider database={state.database}>
          <OpenSync
            database={state.database}
            keyStore={state.keyStore}
            runner={runner}
            onStart={() => {
              running.current ??= startDevSync(state.database, state.keyStore);
              setRunner(running.current);
            }}
            onStop={stop}
          />
        </DatabaseProvider>
      ) : (
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {state.kind === 'failed' ? (
              <CircleAlert size={18} color={colors.mutedForeground} />
            ) : (
              <LiveDot />
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Line>
                {state.kind === 'failed' ? `Could not open: ${state.message}` : 'Opening...'}
              </Line>
            </View>
          </View>
        </Card>
      )}
    </FormScreen>
  );
}
