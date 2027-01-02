import { Stack } from 'expo-router';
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
import { useAppDataState } from '@/data/app/AppDataProvider';
import { useDatabase } from '@/data/DatabaseProvider';
import { fixturesEnabled } from '@/data/fixtures/enabled';
import { keepSiteData, siteDataState, type SiteDataState } from '@/data/keep-site-data';
import { locationPermission, readLocationOnce } from '@/lib/location';
import { isWeb } from '@/theme/platform';
import { fonts, colors } from '@/theme/tokens';

type State =
  | { kind: 'opening' }
  | {
      kind: 'open';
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

const SITE_DATA_TEXT: Record<SiteDataState, string> = {
  kept: 'kept by the browser',
  'not-kept': 'the browser may delete it',
  unsupported: 'nothing to ask on this device',
};

// Whether the browser keeps the site's data (the web), with a way to ask it. The app itself
// asks when a name is saved.
function SiteData() {
  const [siteData, setSiteData] = useState<SiteDataState | null>(null);
  useEffect(() => {
    let cancelled = false;
    void siteDataState().then((value) => {
      if (!cancelled) setSiteData(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return (
    <>
      <Card>
        <Text variant="muted">{`Site data: ${siteData ? SITE_DATA_TEXT[siteData] : '-'}`}</Text>
      </Card>
      {siteData !== null && siteData !== 'unsupported' && (
        <Button
          variant="outline"
          label="Ask the browser to keep the data"
          onPress={() => void keepSiteData().then(setSiteData)}
        />
      )}
    </>
  );
}

// The location package on this device: what the app may do now (read without asking), and one
// read after a press, as checking in at a typed place makes it.
function LocationCheck() {
  const [permission, setPermission] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void locationPermission().then((value) => {
      if (!cancelled) setPermission(value);
    });
    return () => {
      cancelled = true;
    };
  }, [reading]);
  const read = async () => {
    setReading('Reading...');
    const result = await readLocationOnce();
    setReading(
      result.found
        ? `found: ${result.lat.toFixed(5)}, ${result.lng.toFixed(5)}, within ${
            result.accuracyM === null ? '?' : Math.round(result.accuracyM)
          } m`
        : 'none',
    );
  };
  return (
    <>
      <Card>
        <Text testID="location-permission" variant="muted">
          {`Location permission: ${permission ?? '-'}`}
        </Text>
        {reading !== null && (
          <Text testID="location-reading" variant="muted">{`Location: ${reading}`}</Text>
        )}
      </Card>
      <Button variant="outline" label="Read the location" onPress={() => void read()} />
    </>
  );
}

// The app's one database, opened by the root: this screen opens none of its own.
export default function DatabaseScreen() {
  const database = useDatabase();
  const data = useAppDataState();
  const fixture = data.kind === 'open' ? data.fixture : undefined;
  const [state, setState] = useState<State>({ kind: 'opening' });
  const [checks, setChecks] = useState<Check[]>([]);

  // Read again when the root changes the database for another (a fixture, or back).
  useEffect(() => {
    if (fixture === undefined) return;
    let cancelled = false;
    describeDatabase(database).then(
      (info) => {
        if (!cancelled) setState({ kind: 'open', fixture, ...info });
      },
      (error: unknown) => {
        if (!cancelled) {
          setState({
            kind: 'failed',
            message: error instanceof Error ? error.message : String(error),
          });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [database, fixture]);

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
          <Counter database={database} />
        </>
      )}
      <Text variant="label">Device</Text>
      {checks.map((check) => (
        <Card key={check.name}>
          <Text variant="muted">{`${check.name}: ${check.ok ? 'ok' : 'FAILED'}: ${check.detail}`}</Text>
        </Card>
      ))}
      <LocationCheck />
      {isWeb && <SiteData />}
    </FormScreen>
  );
}
