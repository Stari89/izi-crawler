// The device's sync against a running API. Run with `test:api` (jest.api.config.js); the normal
// suite does not pick this file up.
import { migrate } from '../db/migrate';
import { migrations } from '../db/migrations';
import { createTestDatabase } from '../db/testing/test-database';
import type { Database } from '../db/types';
import { type AppData, createAppData } from '../app/app-data';
import { deleteOnServer } from '../app/delete-my-data';
import { readIdentity } from '../identity/identity';
import { createMemoryKeyStore } from '../identity/key-store';
import { readActionTables } from '../testing/device-database';
import { setName } from '../me';
import { openAppDatabase } from '../open';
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
    // Leaves nothing behind when a test failed before its own deletion.
    if (identity?.registered) await deleteOnServer({ api, keyStore, deviceId: identity.deviceId });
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

it("deletes the person's data, and the server then knows neither the device nor its token", async () => {
  const { deviceId } = (await readIdentity(database))!;
  const accessToken = await createSession({ database, api, keyStore }).withToken(
    async (token) => token,
  );

  expect(await deleteOnServer({ api, keyStore, deviceId })).toBe('deleted');

  await expect(api.challenge({ deviceId })).rejects.toMatchObject({
    status: 404,
    code: 'device_unknown',
  });
  await expect(api.deleteMe(accessToken)).rejects.toMatchObject({ status: 401 });
  // Asked again, as after a lost answer: the device is unknown, which is deleted.
  expect(await deleteOnServer({ api, keyStore, deviceId })).toBe('deleted');
  await database.run('UPDATE identity SET registered_at = NULL');
});

describe('the app-wide controller against the real API', () => {
  let app: AppData;

  async function until(condition: () => Promise<boolean>, what: string): Promise<void> {
    for (let i = 0; i < 400; i++) {
      if (await condition()) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`Timed out waiting until ${what}`);
  }
  const identity = async () => (await readIdentity(app.database))!;
  const waiting = async () =>
    (await app.database.get<{ n: number }>(
      "SELECT count(*) AS n FROM outbox WHERE status = 'waiting'",
    ))!.n;

  afterEach(async () => {
    await app.deleteMyData().catch(() => undefined);
    await app.close();
  });

  it('is quiet until there is a name, sends it, and Delete my data leaves a new person', async () => {
    app = createAppData({
      open: (fixture) => openAppDatabase(fixture),
      createApi: () => api,
      deviceKeyStore: createMemoryKeyStore(),
    });
    app.open(null);
    await until(async () => app.state().kind === 'open', 'the database is open');
    const first = await identity();
    expect(first.registered).toBe(false);
    await expect(api.challenge({ deviceId: first.deviceId })).rejects.toMatchObject({
      code: 'device_unknown',
    });

    await setName(app.database, 'Ana');
    await until(
      async () => (await identity()).registered && (await waiting()) === 0,
      'the name is sent',
    );
    await expect(api.challenge({ deviceId: first.deviceId })).resolves.toBeTruthy();

    expect(await app.deleteMyData()).toBe('deleted');
    const second = await identity();
    expect(second.deviceId).not.toBe(first.deviceId);
    expect(second.personId).not.toBe(first.personId);
    expect(second.registered).toBe(false);
    expect(await app.database.all('SELECT * FROM me')).toEqual([]);
    expect(await app.database.all('SELECT * FROM outbox')).toEqual([]);
    await expect(api.challenge({ deviceId: first.deviceId })).rejects.toMatchObject({
      code: 'device_unknown',
    });
  });
});
