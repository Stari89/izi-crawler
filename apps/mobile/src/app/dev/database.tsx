import { Stack, useLocalSearchParams } from 'expo-router';
import { CircleAlert, Plus } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { FormScreen } from '@/components/FormScreen';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { LiveDot } from '@/components/ui/pill';
import { Text } from '@/components/ui/text';
import {
  addOneToCounter,
  checkSecureStorage,
  checkSigning,
  describeDatabase,
  useCounter,
  type Check,
} from '@/data/device-check';
import type { Database } from '@/data/db/types';
import { DatabaseProvider } from '@/data/DatabaseProvider';
import { fixturesEnabled } from '@/data/fixtures/enabled';
import { openAppDatabase } from '@/data/open';
import { fonts, colors } from '@/theme/tokens';

type State =
  | { kind: 'opening' }
  | {
      kind: 'open';
      database: Database;
      fixture: string | null;
      sqliteVersion: string;
      schemaVersion: number;
    }
  | { kind: 'failed'; message: string };

function Counter({ database }: { database: Database }) {
  const value = useCounter();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <Card>
        <Text style={{ fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>
          {`Counter: ${value ?? '-'}`}
        </Text>
      </Card>
      <Button
        variant="outline"
        label="Add one"
        icon={Plus}
        onPress={() => {
          setError(null);
          addOneToCounter(database).catch((e: unknown) =>
            setError(e instanceof Error ? e.message : String(e)),
          );
        }}
      />
      {error !== null && <Text variant="muted">{`Could not add: ${error}`}</Text>}
    </>
  );
}

// Keyed by the fixture, so another fixture starts again from "Opening".
export default function DatabaseScreen() {
  const { fixture } = useLocalSearchParams<{ fixture?: string }>();
  const fixtureName = typeof fixture === 'string' ? fixture : null;
  return <DatabaseView key={fixtureName ?? ''} fixtureName={fixtureName} />;
}

function DatabaseView({ fixtureName }: { fixtureName: string | null }) {
  const [state, setState] = useState<State>({ kind: 'opening' });
  const [checks, setChecks] = useState<Check[]>([]);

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
        const info = await describeDatabase(database);
        if (!cancelled) setState({ kind: 'open', database, fixture, ...info });
      } catch (error) {
        if (!cancelled) {
          setState({
            kind: 'failed',
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }
    })();
    return () => {
      cancelled = true;
      // Gives up an opening still in flight, and closes an open database; both inside the data
      // layer's chain, so the next opening of the file waits for them.
      controller.abort();
      void opened?.close().catch(() => undefined);
    };
  }, [fixtureName]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([checkSecureStorage(), checkSigning()]).then((result) => {
      if (!cancelled) setChecks(result);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const statusText =
    state.kind === 'opening'
      ? 'Opening...'
      : state.kind === 'open'
        ? `Open: SQLite ${state.sqliteVersion}, schema version ${state.schemaVersion}`
        : `Could not open: ${state.message}`;

  return (
    <FormScreen>
      <Stack.Screen options={{ title: 'Database' }} />
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          {state.kind === 'failed' ? (
            <CircleAlert size={18} color={colors.mutedForeground} />
          ) : (
            <LiveDot />
          )}
          <Text style={{ flex: 1, minWidth: 0, fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>
            {statusText}
          </Text>
        </View>
      </Card>
      {state.kind === 'open' && (
        <>
          <Text variant="muted">{`Fixture: ${state.fixture ?? 'none'}`}</Text>
          {/* Display only: never a guard for a require or import (see open.ts). */}
          <Text variant="muted">{`Fixtures: ${fixturesEnabled ? 'on' : 'off'}`}</Text>
          <DatabaseProvider database={state.database}>
            <Counter database={state.database} />
          </DatabaseProvider>
        </>
      )}
      <Text variant="label">Device</Text>
      {checks.map((check) => (
        <Card key={check.name}>
          <Text variant="muted">{`${check.name}: ${check.ok ? 'ok' : 'FAILED'}: ${check.detail}`}</Text>
        </Card>
      ))}
    </FormScreen>
  );
}
