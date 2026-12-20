import Constants from 'expo-constants';
import { Stack } from 'expo-router';
import { CircleAlert, RefreshCw } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { devHostUri, resolveApiUrl } from '@/api/api-url';
import { fetchHealth, type HealthResult } from '@/api/health';
import { FormScreen } from '@/components/FormScreen';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { LiveDot } from '@/components/ui/pill';
import { Text } from '@/components/ui/text';
import { isWeb } from '@/theme/platform';
import { colors, fonts } from '@/theme/tokens';

const apiUrl = resolveApiUrl(
  process.env.EXPO_PUBLIC_API_URL,
  __DEV__
    ? devHostUri(Constants.expoConfig?.hostUri, isWeb, isWeb ? window.location.host : undefined)
    : undefined,
);

export default function HealthScreen() {
  const [result, setResult] = useState<HealthResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  const loading = apiUrl !== undefined && result === null;

  useEffect(() => {
    if (!apiUrl) return;
    let cancelled = false;
    void fetchHealth(apiUrl).then((r) => {
      if (!cancelled) setResult(r);
    });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const checkAgain = () => {
    setResult(null);
    setAttempt((n) => n + 1);
  };

  if (!apiUrl) {
    return (
      <FormScreen>
        <Stack.Screen options={{ title: 'API health' }} />
        <Text style={{ fontFamily: fonts.display, fontSize: 19 }}>API URL not configured</Text>
        <Text variant="muted">
          Set EXPO_PUBLIC_API_URL (see apps/mobile/.env.example), or run the app from the Expo dev
          server, and restart the bundler.
        </Text>
      </FormScreen>
    );
  }

  const failing =
    result?.kind === 'degraded'
      ? Object.entries(result.body.checks)
          .filter(([, state]) => state === 'down')
          .map(([name]) => name)
      : [];
  const statusText = loading
    ? 'Checking...'
    : result?.kind === 'ok'
      ? 'Status: ok'
      : result?.kind === 'degraded'
        ? 'Status: degraded'
        : result?.kind === 'unreachable'
          ? `Unreachable: ${result.error}`
          : '';

  return (
    <FormScreen pinBottom>
      <Stack.Screen options={{ title: 'API health' }} />
      <Card>
        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {loading || result?.kind === 'ok' ? (
              <LiveDot />
            ) : (
              <CircleAlert size={18} color={colors.mutedForeground} />
            )}
            <Text style={{ flex: 1, minWidth: 0, fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>
              {statusText}
            </Text>
          </View>
          {failing.map((name) => (
            <Text key={name} variant="muted">{`Failing: ${name}`}</Text>
          ))}
          {result && result.kind !== 'unreachable' && (
            <Text variant="muted">{`API version: ${result.body.version}`}</Text>
          )}
        </View>
      </Card>
      <Text variant="label">API</Text>
      <Card>
        <Text
          style={{ fontFamily: fonts.label, fontSize: 12.5, color: colors.mutedForeground }}
        >{`API: ${apiUrl}`}</Text>
      </Card>
      <View style={{ flex: 1 }} />
      <Button
        variant="outline"
        label="Check again"
        icon={RefreshCw}
        onPress={checkAgain}
        disabled={loading}
      />
    </FormScreen>
  );
}
