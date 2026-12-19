import Constants from 'expo-constants';
import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { Button, ScrollView, StyleSheet } from 'react-native';

import { resolveApiUrl } from '@/api/api-url';
import { fetchHealth, type HealthResult } from '@/api/health';
import { Text } from '@/components/ui/text';
import { fonts } from '@/theme/tokens';

const apiUrl = resolveApiUrl(
  process.env.EXPO_PUBLIC_API_URL,
  __DEV__ ? Constants.expoConfig?.hostUri : undefined,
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
      <ScrollView contentContainerStyle={styles.container}>
        <Stack.Screen options={{ title: 'API health' }} />
        <Text style={styles.title}>API URL not configured</Text>
        <Text>
          Set EXPO_PUBLIC_API_URL (see apps/mobile/.env.example), or run the app from the Expo dev
          server, and restart the bundler.
        </Text>
      </ScrollView>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: 'API health' }} />
      <Text style={styles.title}>API health</Text>
      <Text>API: {apiUrl}</Text>
      {loading && <Text>Checking...</Text>}
      {result?.kind === 'ok' && <Text>Status: ok</Text>}
      {result?.kind === 'degraded' && (
        <>
          <Text>Status: degraded</Text>
          {Object.entries(result.body.checks)
            .filter(([, state]) => state === 'down')
            .map(([name]) => (
              <Text key={name}>Failing: {name}</Text>
            ))}
        </>
      )}
      {result?.kind === 'unreachable' && <Text>Unreachable: {result.error}</Text>}
      {result && result.kind !== 'unreachable' && <Text>API version: {result.body.version}</Text>}
      <Button title="Check again" onPress={checkAgain} disabled={loading} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 12 },
  title: { fontSize: 22, fontFamily: fonts.bodySemibold },
});
