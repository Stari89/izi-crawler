import { ACCESS_TOKEN_TTL_SECONDS } from '@izi-crawler/shared';

import { now, resetClock, setClock } from '../clock';
import { migrate } from '../db/migrate';
import { migrations } from '../db/migrations';
import { createTestDatabase } from '../db/testing/test-database';
import type { Database } from '../db/types';
import { IdentityKeyMissingError, readIdentity } from '../identity/identity';
import { createMemoryKeyStore, type KeyStore } from '../identity/key-store';
import { ApiResponseError, ApiUnreachableError } from './api';
import { createSession, type Session } from './session';
import { createFakeServer, type FakeServer } from './testing/fake-server';

jest.mock('expo-crypto', () => jest.requireActual('../testing/expo-crypto-node'));

const START = Date.parse('2026-12-31T18:00:00.000Z');
const SECOND = 1000;

let db: Database;
let keyStore: KeyStore;
let server: FakeServer;
let session: Session;

const newSession = () => createSession({ database: db, api: server, keyStore });
const moveClock = (ms: number) => {
  const moved = now().getTime() + ms;
  setClock(() => new Date(moved));
};

// A call the server checks the token of. Gives the token it was made with.
const pulled = (of: Session = session) =>
  of.withToken(async (accessToken) => {
    await server.pull(accessToken, { person: { after: 0 }, crawls: [] });
    return accessToken;
  });

const made = () => server.calls.map(({ call }) => call);
const isRegistered = async () => (await readIdentity(db))?.registered;

beforeEach(async () => {
  setClock(() => new Date(START));
  db = createTestDatabase();
  await migrate(db, migrations);
  keyStore = createMemoryKeyStore();
  server = createFakeServer();
  session = newSession();
});

afterEach(() => {
  resetClock();
  db.close();
});

describe('registering and the token', () => {
  it('the first call registers, gets a token and marks the identity registered', async () => {
    await pulled();

    expect(made()).toEqual(['registerDevice', 'challenge', 'token', 'pull']);
    expect(await isRegistered()).toBe(true);
  });

  it('a second call reuses the token', async () => {
    const first = await pulled();
    server.calls.length = 0;

    expect(await pulled()).toBe(first);
    expect(made()).toEqual(['pull']);
  });

  it('a restart does not register again', async () => {
    await pulled();
    server.calls.length = 0;

    await pulled(newSession());
    expect(made()).toEqual(['challenge', 'token', 'pull']);
  });

  it('calls that overlap share one registration and one token', async () => {
    const [a, b] = await Promise.all([pulled(), pulled()]);

    expect(a).toBe(b);
    expect(made()).toEqual(['registerDevice', 'challenge', 'token', 'pull', 'pull']);
  });

  it('a token with more than 60 seconds left is still used', async () => {
    const first = await pulled();
    moveClock((ACCESS_TOKEN_TTL_SECONDS - 61) * SECOND);

    expect(await pulled()).toBe(first);
  });

  it('a token within 60 seconds of its end is renewed before the call', async () => {
    const first = await pulled();
    server.calls.length = 0;
    moveClock((14 * 60 + 30) * SECOND);

    expect(await pulled()).not.toBe(first);
    expect(made()).toEqual(['challenge', 'token', 'pull']);
  });

  it('a token the server calls expired is renewed and the call repeated once', async () => {
    const first = await pulled();
    server.calls.length = 0;
    server.expireTokens();

    expect(await pulled()).not.toBe(first);
    expect(made()).toEqual(['pull', 'challenge', 'token', 'pull']);
  });

  it('a second 401 rejects with that error', async () => {
    await pulled();
    server.calls.length = 0;
    const second = new ApiResponseError(401, 'token_invalid');
    server.failNext('pull', new ApiResponseError(401, 'token_expired'));
    server.failNext('pull', second);

    await expect(pulled()).rejects.toBe(second);
    expect(made()).toEqual(['pull', 'challenge', 'token', 'pull']);
  });

  it('calls that get a 401 together share one new token', async () => {
    await pulled();
    server.calls.length = 0;
    server.expireTokens();

    const [a, b] = await Promise.all([pulled(), pulled()]);
    expect(a).toBe(b);
    expect(made().filter((call) => call === 'token')).toHaveLength(1);
  });

  it.each([
    new ApiResponseError(401, 'signature_invalid'),
    new ApiResponseError(500, null),
    new ApiUnreachableError('gone'),
  ])('passes "%s" of the call on without a retry', async (error) => {
    await pulled();
    server.calls.length = 0;
    server.failNext('pull', error);

    await expect(pulled()).rejects.toBe(error);
    expect(made()).toEqual(['pull']);
  });

  it('device_unknown registers again', async () => {
    await pulled();
    server.forgetDevice((await readIdentity(db))!.deviceId);
    server.calls.length = 0;

    await pulled(newSession());
    expect(made()).toEqual(['challenge', 'registerDevice', 'challenge', 'token', 'pull']);
    expect(await isRegistered()).toBe(true);
  });

  it("device_unknown starts the person's feed again and leaves the crawls' positions", async () => {
    await pulled();
    await db.run(
      "INSERT INTO feed_positions (feed, position) VALUES ('person', 4), ('a-crawl', 2)",
    );
    server.forgetDevice((await readIdentity(db))!.deviceId);

    await pulled(newSession());
    expect(await db.all('SELECT * FROM feed_positions')).toEqual([
      { feed: 'a-crawl', position: 2 },
    ]);
  });

  it('a 404 that is not device_unknown (no such route) does not register again', async () => {
    await markRegisteredBefore();
    const noRoute = new ApiResponseError(404, 'not_found');
    server.failNext('challenge', noRoute);

    await expect(pulled(newSession())).rejects.toBe(noRoute);
    expect(made()).toEqual(['challenge']);
  });

  it('a second device_unknown rejects', async () => {
    await markRegisteredBefore();
    const second = new ApiResponseError(404, 'device_unknown');
    server.failNext('challenge', new ApiResponseError(404, 'device_unknown'));
    server.failNext('challenge', second);

    await expect(pulled(newSession())).rejects.toBe(second);
    expect(made()).toEqual(['challenge', 'registerDevice', 'challenge']);
  });

  it('registers again only once in one call, also after a 401', async () => {
    await markRegisteredBefore();
    const second = new ApiResponseError(404, 'device_unknown');
    server.failNext('challenge', new ApiResponseError(404, 'device_unknown'));
    server.failNext('pull', new ApiResponseError(401, 'token_expired'));
    const restarted = newSession();

    await expect(
      restarted.withToken((accessToken) => {
        server.failNext('challenge', second);
        return server.pull(accessToken, { person: { after: 0 }, crawls: [] });
      }),
    ).rejects.toBe(second);
    expect(made().filter((call) => call === 'registerDevice')).toHaveLength(1);
  });

  it('a 409 on registering rejects with ApiResponseError and nothing is marked', async () => {
    server.failNext('registerDevice', new ApiResponseError(409, 'device_exists'));

    await expect(pulled()).rejects.toMatchObject({ name: 'ApiResponseError', status: 409 });
    expect(await isRegistered()).toBe(false);
    expect(made()).toEqual(['registerDevice']);
  });

  it('no connection while registering rejects with ApiUnreachableError and nothing is marked', async () => {
    server.offline(true);

    await expect(pulled()).rejects.toThrow(ApiUnreachableError);
    expect(await isRegistered()).toBe(false);

    server.offline(false);
    await pulled();
    expect(await isRegistered()).toBe(true);
  });

  it('passes a missing key on', async () => {
    await pulled();
    await keyStore.clear();

    await expect(pulled()).rejects.toThrow(IdentityKeyMissingError);
  });

  it('the token is not written anywhere', async () => {
    const save = jest.spyOn(keyStore, 'save');
    const token = await pulled();

    const tables = await db.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    );
    const stored: unknown[] = [];
    for (const { name } of tables) {
      const columns = await db.all<{ name: string }>('SELECT name FROM pragma_table_info(?)', [
        name,
      ]);
      for (const row of await db.all(`SELECT * FROM "${name}"`)) {
        stored.push(...columns.map((column) => row[column.name]));
      }
    }
    expect(stored).toContain((await readIdentity(db))!.publicKey);
    expect(stored.filter((value) => String(value).includes(token))).toEqual([]);
    expect(save).toHaveBeenCalledTimes(1);
    expect(await keyStore.load()).toEqual(save.mock.calls[0]![0]);
  });
});

// A device that registered in an earlier run of the app.
async function markRegisteredBefore() {
  await pulled();
  server.calls.length = 0;
}
