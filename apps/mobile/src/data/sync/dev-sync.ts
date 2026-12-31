import Constants from 'expo-constants';
import { useMemo } from 'react';

import { resolveApiUrl } from '@/api/api-url';
import { isWeb } from '@/theme/platform';

import { startCrawl } from '../crawls';
import type { Database } from '../db/types';
import { ensureIdentity } from '../identity/identity';
import { createDeviceKeyStore, createMemoryKeyStore, type KeyStore } from '../identity/key-store';
import { setName } from '../me';
import { useQuery } from '../use-query';
import { createHttpApi } from './http-api';
import { startSync, type SyncRunner } from './runner';

// What the Dev → Sync screen needs beyond the app's own hooks and actions.

// Null when the device has no identity yet.
export function useIdentity(): { deviceId: string; registered: boolean } | null | undefined {
  const { rows } = useQuery<{ device_id: string; registered_at: string | null }>(
    'SELECT device_id, registered_at FROM identity WHERE id = 1',
    [],
    ['identity'],
  );
  return useMemo(() => {
    if (!rows) return undefined;
    const row = rows[0];
    return row ? { deviceId: row.device_id, registered: row.registered_at !== null } : null;
  }, [rows]);
}

// The device has one key. A fixture's identity gets its own in memory: saving it as the device's
// would overwrite the key of the real identity.
export function createDevKeyStore(fixture: string | null): KeyStore {
  return fixture === null ? createDeviceKeyStore() : createMemoryKeyStore();
}

// Throws when there is no API address.
export function startDevSync(database: Database, keyStore: KeyStore): SyncRunner {
  const url = resolveApiUrl(
    process.env.EXPO_PUBLIC_API_URL,
    __DEV__ ? Constants.expoConfig?.hostUri : undefined,
    isWeb ? window.location.hostname : undefined,
  );
  if (!url) throw new Error('API URL not configured');
  return startSync({ database, api: createHttpApi(url), keyStore });
}

export async function setTesterName(database: Database, keyStore: KeyStore): Promise<void> {
  await ensureIdentity(database, keyStore);
  await setName(database, 'Tester');
}

export async function startDevCrawl(database: Database, keyStore: KeyStore): Promise<void> {
  await ensureIdentity(database, keyStore);
  await startCrawl(database);
}
