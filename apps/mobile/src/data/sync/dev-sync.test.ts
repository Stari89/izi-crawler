import { act, waitFor } from '@testing-library/react-native';

import type { Database } from '../db/types';
import { migrate } from '../db/migrate';
import { migrations } from '../db/migrations';
import { createTestDatabase } from '../db/testing/test-database';
import { readIdentity } from '../identity/identity';
import { createMemoryKeyStore } from '../identity/key-store';
import { readActionTables, renderDataHook } from '../testing/device-database';
import {
  createDevKeyStore,
  setTesterName,
  startDevCrawl,
  startDevSync,
  useIdentity,
} from './dev-sync';
import { createHttpApi } from './http-api';
import { startSync } from './runner';

const mockStored = new Map<string, string>();
jest.mock('expo-crypto', () => jest.requireActual('../testing/expo-crypto-node'));
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockStored.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void mockStored.set(key, value),
}));
jest.mock('./http-api', () => ({ createHttpApi: jest.fn(() => 'the api') }));
jest.mock('./runner', () => ({ startSync: jest.fn(() => 'the runner') }));

const envUrl = process.env.EXPO_PUBLIC_API_URL;
let db: Database;

beforeEach(async () => {
  jest.clearAllMocks();
  mockStored.clear();
  db = createTestDatabase();
  await migrate(db, migrations);
});

afterEach(async () => {
  if (envUrl === undefined) delete process.env.EXPO_PUBLIC_API_URL;
  else process.env.EXPO_PUBLIC_API_URL = envUrl;
  await db.close();
});

describe('useIdentity', () => {
  it('is null before there is an identity, and follows the row', async () => {
    const { result } = await renderDataHook(db, useIdentity);
    await waitFor(() => expect(result.current).toBeNull());
    await act(() => setTesterName(db, createMemoryKeyStore()));
    const { deviceId } = (await readIdentity(db))!;
    await waitFor(() => expect(result.current).toEqual({ deviceId, registered: false }));
    await act(() => db.run("UPDATE identity SET registered_at = '2026-12-31T18:00:00.000Z'"));
    await waitFor(() => expect(result.current).toEqual({ deviceId, registered: true }));
  });
});

describe('the actions', () => {
  it('setTesterName makes the identity and sets the name', async () => {
    await setTesterName(db, createMemoryKeyStore());
    const { me, outbox } = await readActionTables(db);
    expect(me).toMatchObject([{ name: 'Tester' }]);
    expect(outbox).toMatchObject([{ type: 'set-name' }]);
  });

  it('startDevCrawl makes the identity and starts a crawl', async () => {
    await startDevCrawl(db, createMemoryKeyStore());
    const { crawls, outbox } = await readActionTables(db);
    expect(crawls).toHaveLength(1);
    expect(outbox).toMatchObject([{ type: 'start-crawl' }]);
  });
});

describe('createDevKeyStore', () => {
  it("is the device's own for the real database", async () => {
    await setTesterName(db, createDevKeyStore(null));
    expect(mockStored.size).toBe(1);
  });

  it("never touches the device's own key for a fixture", async () => {
    await setTesterName(db, createDevKeyStore('empty'));
    expect(mockStored.size).toBe(0);
  });
});

describe('startDevSync', () => {
  it('starts the sync against the resolved address', () => {
    process.env.EXPO_PUBLIC_API_URL = 'http://sync.test';
    const keyStore = createMemoryKeyStore();
    expect(startDevSync(db, keyStore)).toBe('the runner');
    expect(createHttpApi).toHaveBeenCalledWith('http://sync.test');
    expect(startSync).toHaveBeenCalledWith({ database: db, api: 'the api', keyStore });
  });

  it('starts nothing without an address', () => {
    delete process.env.EXPO_PUBLIC_API_URL;
    expect(() => startDevSync(db, createMemoryKeyStore())).toThrow('API URL not configured');
    expect(startSync).not.toHaveBeenCalled();
  });
});
