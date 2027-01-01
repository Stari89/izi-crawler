// The device's sync against a running API. Run with `test:api` (jest.api.config.js); the normal
// suite does not pick this file up.
import { migrate } from '../db/migrate';
import { migrations } from '../db/migrations';
import { createTestDatabase } from '../db/testing/test-database';
import type { Database } from '../db/types';
import { type AppData, createAppData } from '../app/app-data';
import { deleteOnServer } from '../app/delete-my-data';
import { saveCrawlSettings } from '../crawl-settings';
import { startCrawl } from '../crawls';
import { readIdentity } from '../identity/identity';
import { askToJoin, cancelJoinRequest, lookUpInvite } from '../join-requests';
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

    // A crawl, ended through the API: the device's copy says so, and the server lets the person
    // start another, which it would refuse while the first was on.
    const crawlId = await startCrawl(app.database);
    await until(async () => (await waiting()) === 0, 'the crawl is sent');
    const details = () =>
      app.database.get<{ invite_code: string | null; lets_in: string; started_by_name: string }>(
        'SELECT invite_code, lets_in, started_by_name FROM crawl_details WHERE crawl_id = ?',
        [crawlId],
      );
    await until(async () => (await details()) !== null, 'the details came');
    const { invite_code: code } = (await details())!;
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);

    // Crawl settings: the server saves, and the sync after the call brings it to the device.
    expect(await saveCrawlSettings(app, crawlId, { name: ' Stag night ', letsIn: 'members' })).toBe(
      'saved',
    );
    expect(await app.database.get('SELECT name FROM crawls WHERE id = ?', [crawlId])).toEqual({
      name: 'Stag night',
    });
    expect(await details()).toEqual({
      invite_code: code,
      lets_in: 'members',
      started_by_name: 'Ana',
    });
    expect(await saveCrawlSettings(app, crawlId, { name: '' })).toBe('saved');
    expect(await app.database.get('SELECT name FROM crawls WHERE id = ?', [crawlId])).toEqual({
      name: null,
    });
    expect(
      await saveCrawlSettings(app, '00000000-0000-7000-8000-00000000dead', { name: 'x' }),
    ).toBe('not-found');

    expect(await app.endCrawl(crawlId)).toBe('ended');
    // The end takes the code away, and the settings of an ended crawl cannot change.
    await until(async () => (await details())?.invite_code === null, 'the code went with the end');
    expect(await saveCrawlSettings(app, crawlId, { name: 'Late' })).toBe('ended');
    const ended = await app.database.get<{ ended_at: string | null }>(
      'SELECT ended_at FROM crawls WHERE id = ?',
      [crawlId],
    );
    expect(ended?.ended_at).toEqual(expect.any(String));
    expect(await app.endCrawl(crawlId)).toBe('ended');
    const next = await startCrawl(app.database);
    await until(
      async () =>
        (await app.database.get('SELECT 1 FROM crawls WHERE id = ? AND pending_action_id IS NULL', [
          next,
        ])) !== null,
      'the server took the next crawl',
    );
    expect(await app.database.all("SELECT 1 FROM outbox WHERE status = 'refused'")).toEqual([]);
    // The pull brought the first crawl's record as the server has it: the same end.
    expect(await app.database.get('SELECT ended_at FROM crawls WHERE id = ?', [crawlId])).toEqual(
      ended,
    );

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

  // Two devices: Ana starts a crawl, Bor asks to join it with its code. Ana's answers are sent
  // as plain requests with her token: her screen for them comes with the Crew tab.
  it('asks to join by code, cancels, is declined, asks again and is let in', async () => {
    const hostKeys = createMemoryKeyStore();
    app = createAppData({
      open: (fixture) => openAppDatabase(fixture),
      createApi: () => api,
      deviceKeyStore: hostKeys,
    });
    app.open(null);
    await until(async () => app.state().kind === 'open', 'the database is open');
    await setName(app.database, 'Ana');
    const crawlId = await startCrawl(app.database);
    const codeOf = async () =>
      (
        await app.database.get<{ invite_code: string | null }>(
          'SELECT invite_code FROM crawl_details WHERE crawl_id = ?',
          [crawlId],
        )
      )?.invite_code ?? null;
    await until(async () => (await codeOf()) !== null, 'the code came');
    const code = (await codeOf())!;
    const hostToken = await createSession({
      database: app.database,
      api,
      keyStore: hostKeys,
    }).withToken(async (token) => token);
    const answer = async (requestId: string, what: 'let-in' | 'decline') =>
      (
        await fetch(`${url}/crawls/${crawlId}/join-requests/${requestId}/answer`, {
          method: 'POST',
          headers: { authorization: `Bearer ${hostToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ answer: what }),
        })
      ).status;

    const guestDatabase = createTestDatabase();
    await migrate(guestDatabase, migrations);
    const guest = createAppData({
      open: async () => ({ database: guestDatabase, fixture: null }),
      createApi: () => api,
      deviceKeyStore: createMemoryKeyStore(),
    });
    try {
      guest.open(null);
      await until(async () => guest.state().kind === 'open', "the guest's database is open");
      const mine = () =>
        guestDatabase.get<{ id: string; status: string; crawl_id: string; code: string }>(
          'SELECT id, status, crawl_id, code FROM my_join_request',
        );
      const guestIdentity = async () => (await readIdentity(guestDatabase))!;

      // Looking registers the device, and only that.
      expect((await guestIdentity()).registered).toBe(false);
      expect(await lookUpInvite(guest, code)).toMatchObject({
        kind: 'found',
        crawl: { name: null, startedByName: 'Ana', memberCount: 1 },
      });
      expect((await guestIdentity()).registered).toBe(true);
      expect(await lookUpInvite(guest, code === '222222' ? '222223' : '222222')).toEqual({
        kind: 'not-found',
      });

      // The name is still in the outbox when the person asks: it goes first.
      await guest.pauseSync();
      await setName(guestDatabase, 'Bor');
      await guest.startSyncNow();
      expect(await askToJoin(guest, guestDatabase, code)).toBe('asked');
      expect(await mine()).toMatchObject({ status: 'waiting', crawl_id: crawlId, code });
      // Nothing of the crawl itself is on the device.
      expect(await guestDatabase.all('SELECT 1 FROM crawls')).toEqual([]);

      expect(await cancelJoinRequest(guest, (await mine())!.id)).toBe('gone');
      expect(await mine()).toBeNull();

      expect(await askToJoin(guest, guestDatabase, code)).toBe('asked');
      expect(await answer((await mine())!.id, 'decline')).toBe(200);
      expect(await guest.syncNow()).toBe(true);
      expect(await mine()).toMatchObject({ status: 'declined' });

      // "Ask again": a new request in place of the declined one.
      const declinedId = (await mine())!.id;
      expect(await askToJoin(guest, guestDatabase, code)).toBe('asked');
      expect(await mine()).toMatchObject({ status: 'waiting' });
      expect((await mine())!.id).not.toBe(declinedId);

      expect(await answer((await mine())!.id, 'let-in')).toBe(200);
      expect(await guest.syncNow()).toBe(true);
      expect(await mine()).toMatchObject({ status: 'let-in' });
      expect(await guestDatabase.all('SELECT id, ended_at FROM crawls')).toEqual([
        { id: crawlId, ended_at: null },
      ]);
      expect(
        await guestDatabase.all('SELECT name FROM crawl_members WHERE crawl_id = ? ORDER BY name', [
          crawlId,
        ]),
      ).toEqual([{ name: 'Ana' }, { name: 'Bor' }]);
      // In a crawl now: asking anywhere is refused.
      expect(await askToJoin(guest, guestDatabase, code)).toBe('in-crawl');
    } finally {
      await guest.deleteMyData().catch(() => undefined);
      await guest.close();
    }
  });
});
