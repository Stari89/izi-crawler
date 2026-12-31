// The device's sync against a running API. Run with `test:api` (jest.api.config.js); the normal
// suite does not pick this file up.
import { tokenMessage } from '@izi-crawler/shared';

import { migrate } from '../db/migrate';
import { migrations } from '../db/migrations';
import { createTestDatabase } from '../db/testing/test-database';
import type { Database } from '../db/types';
import { readIdentity, signText } from '../identity/identity';
import { createMemoryKeyStore } from '../identity/key-store';
import { readActionTables } from '../testing/device-database';
import { createHttpApi } from './http-api';
import { createSession } from './session';
import { syncOnce } from './sync-once';
import { registerNameStartPull } from './testing/scenario';

jest.mock('expo-crypto', () => jest.requireActual('../testing/expo-crypto-node'));
jest.setTimeout(30_000);

const url = (process.env.IZI_TEST_API_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const api = createHttpApi(url);
const keyStore = createMemoryKeyStore();
let database: Database;

async function isAnswering(): Promise<boolean> {
  try {
    return (await fetch(`${url}/health`, { signal: AbortSignal.timeout(5000) })).ok;
  } catch {
    return false;
  }
}

// The app has no call for this, so the test gets a token and asks itself.
async function deletePerson(deviceId: string): Promise<void> {
  const { challengeId, nonce } = await api.challenge({ deviceId });
  const signature = await signText(keyStore, tokenMessage({ challengeId, nonce }));
  const { accessToken } = await api.token({ challengeId, signature });
  const response = await fetch(`${url}/me`, {
    method: 'DELETE',
    headers: { authorization: `Bearer ${accessToken}` },
  });
  expect(response.status).toBe(204);
}

beforeAll(async () => {
  database = createTestDatabase();
  await migrate(database, migrations);
  if (!(await isAnswering())) {
    throw new Error(
      `The API is not answering at ${url}. Locally: npm run dev:infra, npm run db:migrate, npm run dev:api.`,
    );
  }
});

afterAll(async () => {
  try {
    const identity = await readIdentity(database);
    if (identity?.registered) await deletePerson(identity.deviceId);
  } finally {
    await database.close();
  }
});

const positions = () => database.all('SELECT feed, position FROM feed_positions ORDER BY feed');

it('the whole path against the real API', async () => {
  await registerNameStartPull({ database, api, keyStore });
  const before = { positions: await positions(), tables: await readActionTables(database) };

  await syncOnce({ database, api, session: createSession({ database, api, keyStore }) });
  expect({ positions: await positions(), tables: await readActionTables(database) }).toEqual(
    before,
  );
});
