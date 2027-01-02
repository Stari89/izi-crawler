// The device's sync against a running API. Run with `test:api` (jest.api.config.js); the normal
// suite does not pick this file up.
import { migrate } from '../db/migrate';
import { migrations } from '../db/migrations';
import { createTestDatabase } from '../db/testing/test-database';
import type { Database } from '../db/types';
import { type AppData, createAppData } from '../app/app-data';
import { deleteOnServer } from '../app/delete-my-data';
import { answerJoinRequest } from '../crawl-join-requests';
import { changeVenue, undoCheckIn } from '../check-in-changes';
import { checkIn } from '../check-ins';
import { saveCrawlSettings } from '../crawl-settings';
import { startCrawl } from '../crawls';
import { readIdentity } from '../identity/identity';
import { askToJoin, cancelJoinRequest, lookUpInvite } from '../join-requests';
import { leaveCrawl } from '../leaving';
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

  // Three devices: Ana starts a crawl, Bor and Cita ask to join it with its code. Every answer
  // is given as the Crew tab gives it: the request from the device's own database, then the call.
  it('asks to join by code, cancels, is declined, asks again and is let in; then any member lets in', async () => {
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

    // The requests a device holds of the crawl, by the name of who asks.
    const waitingOn = async (device: AppData, database: Database) => {
      expect(await device.syncNow()).toBe(true);
      const rows = await database.all<{ id: string; name: string }>(
        'SELECT id, name FROM crawl_join_requests WHERE crawl_id = ? ORDER BY name',
        [crawlId],
      );
      return Object.fromEntries(rows.map((row) => [row.name, row.id]));
    };
    const membersOn = async (database: Database) =>
      (
        await database.all<{ name: string }>(
          'SELECT name FROM crawl_members WHERE crawl_id = ? ORDER BY name',
          [crawlId],
        )
      ).map(({ name }) => name);

    const guests: { device: AppData; database: Database }[] = [];
    async function newGuest() {
      const database = createTestDatabase();
      await migrate(database, migrations);
      const device = createAppData({
        open: async () => ({ database, fixture: null }),
        createApi: () => api,
        deviceKeyStore: createMemoryKeyStore(),
      });
      guests.push({ device, database });
      device.open(null);
      await until(async () => device.state().kind === 'open', "a guest's database is open");
      return { device, database };
    }

    try {
      const { device: guest, database: guestDatabase } = await newGuest();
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
      // The admin's device has the request, with the name.
      expect(await waitingOn(app, app.database)).toEqual({ Bor: (await mine())!.id });

      expect(await cancelJoinRequest(guest, (await mine())!.id)).toBe('gone');
      expect(await mine()).toBeNull();
      expect(await waitingOn(app, app.database)).toEqual({});

      expect(await askToJoin(guest, guestDatabase, code)).toBe('asked');
      const firstId = (await waitingOn(app, app.database)).Bor!;
      expect(await answerJoinRequest(app, crawlId, firstId, 'decline')).toBe('done');
      expect(await app.database.all('SELECT 1 FROM crawl_join_requests')).toEqual([]);
      // The first answer counted.
      expect(await answerJoinRequest(app, crawlId, firstId, 'let-in')).toBe('gone');
      expect(await guest.syncNow()).toBe(true);
      expect(await mine()).toMatchObject({ status: 'declined' });

      // "Ask again": a new request in place of the declined one.
      expect(await askToJoin(guest, guestDatabase, code)).toBe('asked');
      expect(await mine()).toMatchObject({ status: 'waiting' });
      const secondId = (await waitingOn(app, app.database)).Bor!;
      expect(secondId).not.toBe(firstId);
      expect(secondId).toBe((await mine())!.id);

      expect(await answerJoinRequest(app, crawlId, secondId, 'let-in')).toBe('done');
      expect(await membersOn(app.database)).toEqual(['Ana', 'Bor']);
      expect(await app.database.all('SELECT 1 FROM crawl_join_requests')).toEqual([]);
      expect(await guest.syncNow()).toBe(true);
      expect(await mine()).toMatchObject({ status: 'let-in' });
      expect(await guestDatabase.all('SELECT id, ended_at FROM crawls')).toEqual([
        { id: crawlId, ended_at: null },
      ]);
      expect(await membersOn(guestDatabase)).toEqual(['Ana', 'Bor']);
      // In a crawl now: asking anywhere is refused.
      expect(await askToJoin(guest, guestDatabase, code)).toBe('in-crawl');

      // Cita asks. Only admins let people in: the admin's device has her request, and Bor's, a
      // plain member's, has no row of it, though his copy of the crawl's feed is as far along.
      const { device: third, database: thirdDatabase } = await newGuest();
      await setName(thirdDatabase, 'Cita');
      expect(await askToJoin(third, thirdDatabase, code)).toBe('asked');
      const citaId = (await waitingOn(app, app.database)).Cita!;
      expect(await waitingOn(guest, guestDatabase)).toEqual({});
      const positionOn = (database: Database) =>
        database.get('SELECT position FROM feed_positions WHERE feed = ?', [crawlId]);
      expect(await positionOn(guestDatabase)).toEqual(await positionOn(app.database));
      // And the server refuses his answer.
      expect(await answerJoinRequest(guest, crawlId, citaId, 'let-in')).toBe('not-allowed');
      // Until the admin says that any member lets people in: then his device gets the request.
      expect(await saveCrawlSettings(app, crawlId, { letsIn: 'members' })).toBe('saved');
      expect(await waitingOn(guest, guestDatabase)).toEqual({ Cita: citaId });
      // Only admins again: his device loses it, and the admin's keeps it.
      expect(await saveCrawlSettings(app, crawlId, { letsIn: 'admins' })).toBe('saved');
      expect(await waitingOn(guest, guestDatabase)).toEqual({});
      expect(await waitingOn(app, app.database)).toEqual({ Cita: citaId });
      expect(await saveCrawlSettings(app, crawlId, { letsIn: 'members' })).toBe('saved');
      expect(await waitingOn(guest, guestDatabase)).toEqual({ Cita: citaId });
      expect(await answerJoinRequest(guest, crawlId, citaId, 'let-in')).toBe('done');
      expect(await membersOn(guestDatabase)).toEqual(['Ana', 'Bor', 'Cita']);
      expect(await third.syncNow()).toBe(true);
      expect(await membersOn(thirdDatabase)).toEqual(['Ana', 'Bor', 'Cita']);
      expect(await waitingOn(app, app.database)).toEqual({});
      expect(await membersOn(app.database)).toEqual(['Ana', 'Bor', 'Cita']);
    } finally {
      for (const { device } of guests) {
        await device.deleteMyData().catch(() => undefined);
        await device.close();
      }
    }
  }, 60_000);

  // Three devices again: Ana starts a crawl, Bor and Cita are let in. Leaving is the app's own
  // call. Removing a member, making one an admin and stepping down go through `SyncApi`, with
  // the token of the device that asks.
  it('leaves and is let back in; admins are made and step down; is removed and keeps only the notice; the role passes on, and the last leave ends the crawl', async () => {
    app = createAppData({
      open: (fixture) => openAppDatabase(fixture),
      createApi: () => api,
      deviceKeyStore: createMemoryKeyStore(),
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

    const synced = async (device: AppData) => expect(await device.syncNow()).toBe(true);
    const crawlOn = (database: Database) =>
      database.get<{ name: string | null; ended: number; left: number }>(
        `SELECT name, ended_at IS NOT NULL AS ended, left_at IS NOT NULL AS left
         FROM crawls WHERE id = ?`,
        [crawlId],
      );
    const membersOn = async (database: Database) =>
      (
        await database.all<{ name: string; is_admin: number }>(
          'SELECT name, is_admin FROM crawl_members WHERE crawl_id = ? ORDER BY name',
          [crawlId],
        )
      ).map(({ name, is_admin }) => (is_admin === 1 ? `${name} (admin)` : name));
    const requestsOn = async (database: Database) =>
      database.all<{ id: string; name: string; removed_earlier: number }>(
        'SELECT id, name, removed_earlier FROM crawl_join_requests WHERE crawl_id = ?',
        [crawlId],
      );

    const guests: AppData[] = [];
    async function joined(name: string) {
      const database = createTestDatabase();
      await migrate(database, migrations);
      const device = createAppData({
        open: async () => ({ database, fixture: null }),
        createApi: () => api,
        deviceKeyStore: createMemoryKeyStore(),
      });
      guests.push(device);
      device.open(null);
      await until(async () => device.state().kind === 'open', "a guest's database is open");
      await setName(database, name);
      await letIn(device, database);
      return { device, database, personId: (await readIdentity(database))!.personId };
    }
    // The device asks, Ana lets it in, and the device has the crawl.
    async function letIn(device: AppData, database: Database, removedEarlier = false) {
      expect(await askToJoin(device, database, code)).toBe('asked');
      await synced(app);
      const [request] = await requestsOn(app.database);
      expect(request).toMatchObject({ removed_earlier: removedEarlier ? 1 : 0 });
      expect(await answerJoinRequest(app, crawlId, request!.id, 'let-in')).toBe('done');
      await synced(device);
    }

    try {
      const bor = await joined('Bor');
      const cita = await joined('Cita');
      await synced(app);
      expect(await membersOn(app.database)).toEqual(['Ana (admin)', 'Bor', 'Cita']);

      // Bor leaves: he keeps the crawl as it was then, with himself gone from it.
      expect(await leaveCrawl(bor.device, crawlId)).toBe('left');
      expect(await crawlOn(bor.database)).toEqual({ name: null, ended: 0, left: 1 });
      expect(await membersOn(bor.database)).toEqual(['Ana (admin)', 'Cita']);
      await synced(app);
      expect(await membersOn(app.database)).toEqual(['Ana (admin)', 'Cita']);
      // A second leave is answered as the first was, and nobody else can leave for him.
      expect(await leaveCrawl(bor.device, crawlId)).toBe('left');

      // What happens afterwards does not reach him.
      expect(await saveCrawlSettings(app, crawlId, { name: 'Later' })).toBe('saved');
      await synced(bor.device);
      expect(await crawlOn(bor.database)).toEqual({ name: null, ended: 0, left: 1 });
      const heldAt = await bor.database.all('SELECT feed, position FROM feed_positions');
      await synced(bor.device);
      expect(await bor.database.all('SELECT feed, position FROM feed_positions')).toEqual(heldAt);

      // He asks again by the code and is let in: all of it, and in it again.
      await letIn(bor.device, bor.database);
      expect(await crawlOn(bor.database)).toEqual({ name: 'Later', ended: 0, left: 0 });
      expect(await membersOn(bor.database)).toEqual(['Ana (admin)', 'Bor', 'Cita']);

      // Ana makes Cita an admin: both devices have it from the crawl's feed.
      const ana = (await readIdentity(app.database))!.personId;
      expect(
        await app.call((server, token) => server.makeAdmin(token, crawlId, cita.personId)),
      ).toMatchObject({ kind: 'ok', value: {}, synced: true });
      await synced(cita.device);
      for (const database of [app.database, cita.database]) {
        expect(await membersOn(database)).toEqual(['Ana (admin)', 'Bor', 'Cita (admin)']);
      }
      // A plain member makes nobody an admin.
      expect(
        await bor.device.call((server, token) => server.makeAdmin(token, crawlId, bor.personId)),
      ).toMatchObject({ kind: 'refused', status: 403, code: 'not_admin' });
      // Ana steps down, and stays a member. Cita is the last admin, and cannot.
      expect(await app.call((server, token) => server.stepDown(token, crawlId))).toMatchObject({
        kind: 'ok',
        value: {},
      });
      await synced(cita.device);
      for (const database of [app.database, cita.database]) {
        expect(await membersOn(database)).toEqual(['Ana', 'Bor', 'Cita (admin)']);
      }
      expect(
        await cita.device.call((server, token) => server.stepDown(token, crawlId)),
      ).toMatchObject({ kind: 'refused', status: 409, code: 'only_admin' });
      // Cita gives the role back and steps down herself: Ana is the only admin again.
      expect(
        await cita.device.call((server, token) => server.makeAdmin(token, crawlId, ana)),
      ).toMatchObject({ kind: 'ok' });
      expect(
        await cita.device.call((server, token) => server.stepDown(token, crawlId)),
      ).toMatchObject({ kind: 'ok' });
      await synced(app);
      for (const database of [app.database, cita.database]) {
        expect(await membersOn(database)).toEqual(['Ana (admin)', 'Bor', 'Cita']);
      }

      // Ana removes him. Nothing of the crawl stays on his device but the notice. Nobody
      // removes an admin, and sent a second time the removal is done.
      expect(
        await app.call((server, token) => server.removeMember(token, crawlId, ana)),
      ).toMatchObject({ kind: 'refused', status: 403, code: 'target_is_admin' });
      for (let i = 0; i < 2; i++) {
        expect(
          await app.call((server, token) => server.removeMember(token, crawlId, bor.personId)),
        ).toMatchObject({ kind: 'ok', value: {} });
      }
      await synced(bor.device);
      expect(await crawlOn(bor.database)).toBeNull();
      for (const table of ['crawl_members', 'crawl_details', 'crawl_join_requests']) {
        expect(await bor.database.all(`SELECT * FROM ${table}`)).toEqual([]);
      }
      expect(await bor.database.all('SELECT feed FROM feed_positions')).toEqual([
        { feed: 'person' },
      ]);
      expect(
        await bor.database.all('SELECT crawl_id, crawl_name, closed FROM removal_notices'),
      ).toEqual([{ crawl_id: crawlId, crawl_name: 'Later', closed: 0 }]);
      expect(await membersOn(app.database)).toEqual(['Ana (admin)', 'Cita']);
      // The server has nothing more of it for him, and he cannot leave what he is not in.
      expect(await leaveCrawl(bor.device, crawlId)).toBe('not-found');
      expect(await saveCrawlSettings(app, crawlId, { name: 'Later still' })).toBe('saved');
      await synced(bor.device);
      expect(await bor.database.all('SELECT 1 FROM crawls')).toEqual([]);
      expect(await bor.database.all('SELECT crawl_name FROM removal_notices')).toEqual([
        { crawl_name: 'Later' },
      ]);

      // The code shows him nothing, as a code no crawl has. He may ask all the same, and what he
      // holds while he waits is what his removal said: not the crawl's name now, who started it
      // or how many are in it.
      expect(await lookUpInvite(bor.device, code)).toEqual({ kind: 'not-found' });
      expect(await askToJoin(bor.device, bor.database, code)).toBe('asked');
      expect(
        await bor.database.all(
          `SELECT crawl_name, started_by_name, member_count, answered_by, status
           FROM my_join_request`,
        ),
      ).toEqual([
        {
          crawl_name: 'Later',
          started_by_name: null,
          member_count: 0,
          answered_by: 'admins',
          status: 'waiting',
        },
      ]);

      // The request is marked as removed earlier, and an admin lets him back in.
      await letIn(bor.device, bor.database, true);
      expect(await crawlOn(bor.database)).toEqual({ name: 'Later still', ended: 0, left: 0 });
      expect(await leaveCrawl(bor.device, crawlId)).toBe('left');

      // The only admin leaves: the role passes to the member who has been there longest.
      expect(await leaveCrawl(app, crawlId)).toBe('left');
      expect(await crawlOn(app.database)).toEqual({ name: 'Later still', ended: 0, left: 1 });
      expect(await membersOn(app.database)).toEqual(['Cita (admin)']);
      await synced(cita.device);
      expect(await membersOn(cita.database)).toEqual(['Cita (admin)']);

      // The last member leaves: the crawl ends, for her and for those who left before.
      expect(await leaveCrawl(cita.device, crawlId)).toBe('left');
      expect(await crawlOn(cita.database)).toEqual({ name: 'Later still', ended: 1, left: 1 });
      await synced(app);
      expect(await crawlOn(app.database)).toEqual({ name: 'Later still', ended: 1, left: 1 });
      await synced(bor.device);
      expect(await crawlOn(bor.database)).toEqual({ name: 'Later still', ended: 1, left: 1 });
      // Nobody leaves an ended crawl a second time: the answer is the one they had.
      expect(await leaveCrawl(cita.device, crawlId)).toBe('left');
    } finally {
      for (const device of guests) {
        await device.deleteMyData().catch(() => undefined);
        await device.close();
      }
    }
  }, 90_000);

  // Two devices: Ana starts a crawl and lets Bor in. Each checks in through the app's own
  // action, and the other's device gets it by its pull. Then Bor is removed while a check-in of
  // his has not been sent.
  it("checks in at a new place and at the crew's, the other device follows, and a removed member's unsent check-in goes with the crawl", async () => {
    app = createAppData({
      open: (fixture) => openAppDatabase(fixture),
      createApi: () => api,
      deviceKeyStore: createMemoryKeyStore(),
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
    const synced = async (device: AppData) => expect(await device.syncNow()).toBe(true);
    const checkInsOn = (on: Database) =>
      on.all<{ place: string; name: string | null; waits: number }>(
        `SELECT p.name AS place, c.name, c.pending_action_id IS NOT NULL AS waits
         FROM check_ins c JOIN crawl_places p ON p.id = c.place_id
         WHERE c.crawl_id = ? ORDER BY c.happened_at, c.id`,
        [crawlId],
      );
    const placesOn = (on: Database) =>
      on.all<{
        name: string;
        lat: number | null;
        lng: number | null;
        source: string;
        waits: number;
      }>(
        `SELECT name, lat, lng, source, pending_action_id IS NOT NULL AS waits
         FROM crawl_places WHERE crawl_id = ? ORDER BY name`,
        [crawlId],
      );
    const outboxOn = (on: Database) => on.all('SELECT type, status, crawl_id FROM outbox');

    const bor = createTestDatabase();
    await migrate(bor, migrations);
    const guest = createAppData({
      open: async () => ({ database: bor, fixture: null }),
      createApi: () => api,
      deviceKeyStore: createMemoryKeyStore(),
    });
    try {
      guest.open(null);
      await until(async () => guest.state().kind === 'open', "the guest's database is open");
      await setName(bor, 'Bor');
      expect(await askToJoin(guest, bor, code)).toBe('asked');
      await synced(app);
      const request = await app.database.get<{ id: string }>(
        'SELECT id FROM crawl_join_requests WHERE crawl_id = ?',
        [crawlId],
      );
      expect(await answerJoinRequest(app, crawlId, request!.id, 'let-in')).toBe('done');
      await synced(guest);
      const borId = (await readIdentity(bor))!.personId;

      // Ana names a place, with a position. The server takes it, and the row stops waiting.
      await checkIn(app.database, {
        crawlId,
        place: { name: 'Gostilna Lipa', position: { lat: 46.0511, lng: 14.5051, accuracyM: 9 } },
      });
      await synced(app);
      await until(async () => (await waiting()) === 0, 'the check-in is sent');
      expect(await checkInsOn(app.database)).toEqual([
        { place: 'Gostilna Lipa', name: 'Ana', waits: 0 },
      ]);
      const sent = { name: 'Gostilna Lipa', lat: 46.0511, lng: 14.5051, source: 'user', waits: 0 };
      expect(await placesOn(app.database)).toEqual([sent]);

      // Bor's device gets the place and the check-in, and he adds himself to the stop.
      await synced(guest);
      expect(await checkInsOn(bor)).toEqual([{ place: 'Gostilna Lipa', name: 'Ana', waits: 0 }]);
      expect(await placesOn(bor)).toEqual([sent]);
      const place = await bor.get<{ id: string }>('SELECT id FROM crawl_places');
      await checkIn(bor, { crawlId, place: { placeId: place!.id } });
      await synced(guest);
      await synced(app);
      const both = [
        { place: 'Gostilna Lipa', name: 'Ana', waits: 0 },
        { place: 'Gostilna Lipa', name: 'Bor', waits: 0 },
      ];
      expect(await checkInsOn(app.database)).toEqual(both);
      expect(await checkInsOn(bor)).toEqual(both);
      expect(await placesOn(app.database)).toEqual([sent]);

      // Bor's sync stops (no connection, as far as this test can make one), he moves the crew
      // on to a place with no position, and Ana removes him before it is sent.
      await guest.pauseSync();
      await checkIn(bor, { crawlId, place: { name: 'Pet klobukov', position: null } });
      expect(await outboxOn(bor)).toEqual([
        { type: 'check-in', status: 'waiting', crawl_id: crawlId },
      ]);
      expect(
        await app.call((server, token) => server.removeMember(token, crawlId, borId)),
      ).toMatchObject({ kind: 'ok' });
      await guest.startSyncNow();
      await until(
        async () => (await bor.get('SELECT 1 FROM crawls WHERE id = ?', [crawlId])) === null,
        'the crawl is gone from the removed device',
      );
      // The crawl went, and what had not been sent for it went with it. The server refused the
      // check-in or never got it: either way the crew has no stop at the second place.
      await until(async () => (await outboxOn(bor)).length === 0, 'nothing waits');
      expect(await checkInsOn(bor)).toEqual([]);
      expect(await placesOn(bor)).toEqual([]);
      expect(await bor.all('SELECT crawl_id, closed FROM removal_notices')).toEqual([
        { crawl_id: crawlId, closed: 0 },
      ]);
      await synced(app);
      expect(await checkInsOn(app.database)).toEqual(both);
      expect(await placesOn(app.database)).toEqual([sent]);
    } finally {
      await guest.deleteMyData().catch(() => undefined);
      await guest.close();
    }

    // Bor deleted his data: his check-in stays in Ana's crawl, with nobody's name.
    await synced(app);
    expect(await checkInsOn(app.database)).toEqual([
      { place: 'Gostilna Lipa', name: 'Ana', waits: 0 },
      { place: 'Gostilna Lipa', name: null, waits: 0 },
    ]);
    expect(await app.database.all('SELECT person_id FROM check_ins WHERE name IS NULL')).toEqual([
      { person_id: null },
    ]);
  }, 90_000);

  it('changes the venue of a stop and undoes check-ins, by the rules of who may; the other device follows', async () => {
    app = createAppData({
      open: (fixture) => openAppDatabase(fixture),
      createApi: () => api,
      deviceKeyStore: createMemoryKeyStore(),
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
    const synced = async (device: AppData) => expect(await device.syncNow()).toBe(true);
    const checkInsOn = (on: Database) =>
      on.all<{ place: string; name: string | null }>(
        `SELECT p.name AS place, c.name
         FROM check_ins c JOIN crawl_places p ON p.id = c.place_id
         WHERE c.crawl_id = ? ORDER BY c.happened_at, c.id`,
        [crawlId],
      );
    const idOf = async (on: Database, name: string) =>
      (await on.get<{ id: string }>(
        'SELECT id FROM check_ins WHERE crawl_id = ? AND name = ? ORDER BY happened_at DESC',
        [crawlId, name],
      ))!.id;

    const bor = createTestDatabase();
    await migrate(bor, migrations);
    const guest = createAppData({
      open: async () => ({ database: bor, fixture: null }),
      createApi: () => api,
      deviceKeyStore: createMemoryKeyStore(),
    });
    try {
      guest.open(null);
      await until(async () => guest.state().kind === 'open', "the guest's database is open");
      await setName(bor, 'Bor');
      expect(await askToJoin(guest, bor, code)).toBe('asked');
      await synced(app);
      const request = await app.database.get<{ id: string }>(
        'SELECT id FROM crawl_join_requests WHERE crawl_id = ?',
        [crawlId],
      );
      expect(await answerJoinRequest(app, crawlId, request!.id, 'let-in')).toBe('done');
      await synced(guest);

      // Ana makes the stop, with a pin, and Bor adds himself.
      await checkIn(app.database, {
        crawlId,
        place: { name: 'Gostilna Lipa', position: { lat: 46.0511, lng: 14.5051, accuracyM: 9 } },
      });
      await synced(app);
      await synced(guest);
      const lipa = await bor.get<{ id: string }>('SELECT id FROM crawl_places');
      await checkIn(bor, { crawlId, place: { placeId: lipa!.id } });
      await synced(guest);
      await synced(app);
      const hers = await idOf(app.database, 'Ana');
      const his = await idOf(app.database, 'Bor');

      // Bor did not make the stop and is no admin: neither its venue nor her check-in is his.
      expect(
        await changeVenue(guest, bor, { crawlId, checkInId: hers, place: { name: 'Drugam' } }),
      ).toBe('not-yours');
      expect(await undoCheckIn(guest, crawlId, hers)).toBe('not-yours');

      // Ana moves the stop to a new name: both check-ins go with it, and the new place has
      // the old one's pin.
      expect(
        await changeVenue(app, app.database, {
          crawlId,
          checkInId: hers,
          place: { name: 'Lipa pod gradom' },
        }),
      ).toBe('changed');
      const moved = [
        { place: 'Lipa pod gradom', name: 'Ana' },
        { place: 'Lipa pod gradom', name: 'Bor' },
      ];
      expect(await checkInsOn(app.database)).toEqual(moved);
      await synced(guest);
      expect(await checkInsOn(bor)).toEqual(moved);
      // (A place's accuracy is in no record, so the device has only the position.)
      expect(
        await bor.get('SELECT lat, lng FROM crawl_places WHERE name = ?', ['Lipa pod gradom']),
      ).toEqual({ lat: 46.0511, lng: 14.5051 });
      // The same place once more changes nothing and is no error.
      expect(
        await changeVenue(app, app.database, {
          crawlId,
          checkInId: hers,
          place: { name: 'lipa POD gradom' },
        }),
      ).toBe('changed');
      expect(
        await app.database.all('SELECT 1 FROM crawl_places WHERE crawl_id = ?', [crawlId]),
      ).toHaveLength(2);

      // Bor undoes his own; a second undo is told it is gone, and so is a change of venue
      // that names it.
      expect(await undoCheckIn(guest, crawlId, his)).toBe('undone');
      expect(await checkInsOn(bor)).toEqual([moved[0]]);
      expect(await undoCheckIn(guest, crawlId, his)).toBe('gone');
      expect(
        await changeVenue(app, app.database, { crawlId, checkInId: his, place: { name: 'Rog' } }),
      ).toBe('stop-changed');
      await synced(app);
      expect(await checkInsOn(app.database)).toEqual([moved[0]]);

      // He checks in again, and Ana, an admin, undoes that one.
      const place = await bor.get<{ id: string }>('SELECT id FROM crawl_places WHERE name = ?', [
        'Lipa pod gradom',
      ]);
      await checkIn(bor, { crawlId, place: { placeId: place!.id } });
      await synced(guest);
      await synced(app);
      expect(await undoCheckIn(app, crawlId, await idOf(app.database, 'Bor'))).toBe('undone');
      expect(await checkInsOn(app.database)).toEqual([moved[0]]);
      await synced(guest);
      expect(await checkInsOn(bor)).toEqual([moved[0]]);

      // Ana moves the crew on, then says that stop was at the first place after all: by the
      // place's ID, as the screen's list sends it, and the two stops become one.
      await checkIn(app.database, { crawlId, place: { name: 'Rog', position: null } });
      await synced(app);
      expect(await checkInsOn(app.database)).toEqual([moved[0], { place: 'Rog', name: 'Ana' }]);
      const rogCheckIn = await app.database.get<{ id: string }>(
        `SELECT c.id FROM check_ins c JOIN crawl_places p ON p.id = c.place_id
         WHERE c.crawl_id = ? AND p.name = ?`,
        [crawlId, 'Rog'],
      );
      expect(
        await changeVenue(app, app.database, {
          crawlId,
          checkInId: rogCheckIn!.id,
          place: { placeId: place!.id },
        }),
      ).toBe('changed');
      expect(await checkInsOn(app.database)).toEqual([moved[0], moved[0]]);
      await synced(guest);
      expect(await checkInsOn(bor)).toEqual([moved[0], moved[0]]);

      // Once the crawl has ended nothing of it changes.
      expect(await app.endCrawl(crawlId)).toBe('ended');
      expect(await undoCheckIn(app, crawlId, hers)).toBe('ended');
      expect(
        await changeVenue(app, app.database, { crawlId, checkInId: hers, place: { name: 'Rog' } }),
      ).toBe('ended');
    } finally {
      await guest.deleteMyData().catch(() => undefined);
      await guest.close();
    }
  }, 90_000);
});
