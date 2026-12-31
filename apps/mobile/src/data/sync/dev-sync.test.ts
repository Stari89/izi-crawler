import { act, waitFor } from '@testing-library/react-native';

import type { Database } from '../db/types';
import { migrate } from '../db/migrate';
import { migrations } from '../db/migrations';
import { createTestDatabase } from '../db/testing/test-database';
import { ensureIdentity, readIdentity } from '../identity/identity';
import { createMemoryKeyStore } from '../identity/key-store';
import { readActionTables, renderDataHook } from '../testing/device-database';
import { setTesterName, startDevCrawl, useIdentity } from './dev-sync';

jest.mock('expo-crypto', () => jest.requireActual('../testing/expo-crypto-node'));

let db: Database;

beforeEach(async () => {
  db = createTestDatabase();
  await migrate(db, migrations);
});

afterEach(async () => {
  await db.close();
});

describe('useIdentity', () => {
  it('is null before there is an identity, and follows the row', async () => {
    const { result } = await renderDataHook(db, useIdentity);
    await waitFor(() => expect(result.current).toBeNull());
    await act(async () => void (await ensureIdentity(db, createMemoryKeyStore())));
    const { deviceId } = (await readIdentity(db))!;
    await waitFor(() => expect(result.current).toEqual({ deviceId, registered: false }));
    await act(() => db.run("UPDATE identity SET registered_at = '2026-12-31T18:00:00.000Z'"));
    await waitFor(() => expect(result.current).toEqual({ deviceId, registered: true }));
  });
});

describe('the actions', () => {
  beforeEach(async () => {
    await ensureIdentity(db, createMemoryKeyStore());
  });

  it('setTesterName sets the name', async () => {
    await setTesterName(db);
    const { me, outbox } = await readActionTables(db);
    expect(me).toMatchObject([{ name: 'Tester' }]);
    expect(outbox).toMatchObject([{ type: 'set-name' }]);
  });

  it('startDevCrawl starts a crawl', async () => {
    await startDevCrawl(db);
    const { crawls, outbox } = await readActionTables(db);
    expect(crawls).toHaveLength(1);
    expect(outbox).toMatchObject([{ type: 'start-crawl' }]);
  });

  it('neither makes an identity: the root of the app does', async () => {
    const empty = createTestDatabase();
    await migrate(empty, migrations);
    await expect(setTesterName(empty)).rejects.toThrow('needs an identity');
    await empty.close();
  });
});
