import {
  type Action,
  type ActionResult,
  PUSH_MAX_ACTIONS,
  type PushRequest,
  REFUSALS,
  type RefusalCode,
} from '@izi-crawler/shared';
import { waitFor } from '@testing-library/react-native';

import { now, nowIso, resetClock, setClock } from '../clock';
import { startCrawl, useCrawls } from '../crawls';
import { migrate } from '../db/migrate';
import { migrations } from '../db/migrations';
import { createTestDatabase } from '../db/testing/test-database';
import type { Database } from '../db/types';
import { ensureIdentity } from '../identity/identity';
import { createMemoryKeyStore } from '../identity/key-store';
import { newId, resetIdSource } from '../ids';
import { setName, useMe } from '../me';
import { CannotDiscardError, discard, enqueue } from '../outbox/outbox';
import {
  pinClockAndIds,
  PINNED_TIME,
  readActionTables,
  renderDataHook,
} from '../testing/device-database';
import { ApiResponseError, ApiUnreachableError, type SyncApi } from './api';
import { createHttpApi } from './http-api';
import { pushOutbox } from './push';
import { createSession, type Session } from './session';
import { createFakeServer, type FakeServer } from './testing/fake-server';

jest.mock('expo-crypto', () => jest.requireActual('../testing/expo-crypto-node'));

let db: Database;
let server: FakeServer;
let session: Session;

beforeEach(async () => {
  pinClockAndIds();
  db = createTestDatabase();
  await migrate(db, migrations);
  const keyStore = createMemoryKeyStore();
  await ensureIdentity(db, keyStore);
  server = createFakeServer();
  session = createSession({ database: db, api: server, keyStore });
});

afterEach(async () => {
  jest.useRealTimers();
  resetClock();
  resetIdSource();
  await db.close();
});

const push = (api: SyncApi = server) => pushOutbox({ database: db, api, session });
const withPush = (pushCall: SyncApi['push']): SyncApi => ({ ...server, push: pushCall });
const moveClock = (ms: number) => {
  const moved = new Date(now().getTime() + ms);
  setClock(() => moved);
};

const bodies = () =>
  server.calls.filter(({ call }) => call === 'push').map(({ body }) => body as PushRequest);
const sentIds = () => bodies().map(({ actions }) => actions.map(({ id }) => id));

type OutboxRow = {
  id: string;
  status: string;
  refusal_code: string | null;
  refusal_reason: string | null;
  first_sent_at: string | null;
};
const outbox = () =>
  db.all<OutboxRow>(
    'SELECT id, status, refusal_code, refusal_reason, first_sent_at FROM outbox ORDER BY seq',
  );
const outboxIds = async () => (await outbox()).map(({ id }) => id);
const readMe = () => db.get('SELECT name, server_name, name_action_id FROM me');

const accepted = (id: string): ActionResult => ({ id, status: 'accepted' });
const refused = (id: string, code: RefusalCode): ActionResult => ({
  id,
  status: 'refused',
  code,
  reason: REFUSALS[code],
});
const refusedRow = (id: string, code: RefusalCode) =>
  expect.objectContaining({
    id,
    status: 'refused',
    refusal_code: code,
    refusal_reason: REFUSALS[code],
  });

// These add an entry to the outbox and give its ID.

async function addName(name: string): Promise<string> {
  await setName(db, name);
  return (await outboxIds()).at(-1)!;
}

async function addStart(): Promise<string> {
  await startCrawl(db);
  return (await outboxIds()).at(-1)!;
}

async function addDependent(name: string, dependsOn: string[]): Promise<string> {
  const id = newId();
  const action: Action = { id, type: 'set-name', happenedAt: nowIso(), name, dependsOn };
  await db.transaction((tx) => enqueue(tx, action));
  return id;
}

// As a newer version of the app would have written it.
async function addUnknown(): Promise<string> {
  const id = newId();
  const action = { id, type: 'dance', happenedAt: nowIso(), steps: 3 };
  await db.run(
    `INSERT INTO outbox (id, type, action, depends_on, status, created_at)
     VALUES (?, 'dance', ?, '[]', 'waiting', ?)`,
    [id, JSON.stringify(action), nowIso()],
  );
  return id;
}

const isAction = (id: string) => (action: unknown) => (action as { id: string }).id === id;

describe('sending', () => {
  it('the outbox is sent in the order it was made', async () => {
    const name = await addName('Ana');
    const start = await addStart();
    expect(await push()).toBe(2);
    expect(sentIds()).toEqual([[name, start]]);
    expect(bodies()[0]).toMatchObject({
      sentAt: PINNED_TIME,
      actions: [{ type: 'set-name', name: 'Ana' }, { type: 'start-crawl' }],
    });
  });

  it('120 entries go as 50, 50 and 20', async () => {
    for (let i = 0; i < 120; i += 1) await setName(db, `Name ${i}`);
    const made = await outboxIds();
    expect(await push()).toBe(120);
    expect(sentIds().map((ids) => ids.length)).toEqual([50, 50, 20]);
    expect(sentIds().flat()).toEqual(made);
    expect(await outbox()).toEqual([]);
  });

  it('nothing waiting makes no call', async () => {
    expect(await push()).toBe(0);
    expect(server.calls).toEqual([]);
  });

  it('sentAt is the time of the attempt', async () => {
    await addName('Ana');
    server.failNext('push', new ApiUnreachableError('down'));
    await expect(push()).rejects.toThrow(ApiUnreachableError);
    moveClock(60_000);
    server.failNext('push', new ApiUnreachableError('down'));
    await expect(push()).rejects.toThrow(ApiUnreachableError);

    const [first, second] = bodies();
    expect(first!.sentAt).toBe(PINNED_TIME);
    expect(Date.parse(second!.sentAt) - Date.parse(first!.sentAt)).toBe(60_000);
    expect(second!.actions).toEqual(first!.actions);
    // first_sent_at stays that of the first attempt.
    expect(await outbox()).toMatchObject([{ first_sent_at: PINNED_TIME }]);
  });

  it('a repeat with a new token has its own sentAt', async () => {
    await addName('Ana');
    const sentAt: number[] = [];
    const api = withPush((accessToken, body) => {
      sentAt.push(Date.parse(body.sentAt));
      if (sentAt.length > 1) return server.push(accessToken, body);
      moveClock(1_000);
      return Promise.reject(new ApiResponseError(401, 'token_expired'));
    });
    expect(await push(api)).toBe(1);
    expect(sentAt[1]! - sentAt[0]!).toBe(1_000);
  });

  it('with no token to be had, nothing is stamped and the entries can be discarded', async () => {
    const name = await addName('Ana');
    const start = await addStart();
    const before = await readActionTables(db);
    server.offline(true);
    await expect(push()).rejects.toThrow(ApiUnreachableError);
    expect(await readActionTables(db)).toEqual(before);
    expect(await outbox()).toMatchObject([{ first_sent_at: null }, { first_sent_at: null }]);

    await discard(db, start);
    await discard(db, name);
    expect(await outbox()).toEqual([]);
  });

  it('a push request that fails leaves the entries stamped', async () => {
    const name = await addName('Ana');
    const start = await addStart();
    await session.withToken(() => Promise.resolve());
    server.offline(true);
    await expect(push()).rejects.toThrow(ApiUnreachableError);
    expect(await outbox()).toMatchObject([
      { status: 'waiting', first_sent_at: PINNED_TIME },
      { status: 'waiting', first_sent_at: PINNED_TIME },
    ]);
    await expect(discard(db, name)).rejects.toThrow(CannotDiscardError);
    await expect(discard(db, start)).rejects.toThrow(CannotDiscardError);
  });

  it('makes no other request than the token needs', async () => {
    await addName('Ana');
    await push();
    await addName('Bor');
    await push();
    expect(server.calls.map(({ call }) => call)).toEqual([
      'registerDevice',
      'challenge',
      'token',
      'push',
      'push',
    ]);
  });

  it('a batch sent twice makes nothing twice', async () => {
    await addName('Ana');
    await addStart();
    server.failNext('push', new ApiUnreachableError('lost'), { afterApplying: true });
    await expect(push()).rejects.toThrow(ApiUnreachableError);
    expect(server.crawls.size).toBe(1);
    expect(await outbox()).toHaveLength(2);

    expect(await push()).toBe(2);
    expect(server.crawls.size).toBe(1);
    expect(await outbox()).toEqual([]);
  });

  it('first_sent_at is committed before the request leaves', async () => {
    await addName('Ana');
    let seen: OutboxRow[] = [];
    const api = withPush(async (accessToken, body) => {
      // Waits for ever if the transaction is still open.
      seen = await outbox();
      return server.push(accessToken, body);
    });
    await push(api);
    expect(seen).toMatchObject([{ first_sent_at: PINNED_TIME }]);
  });

  it('an entry cannot be discarded once a push has started', async () => {
    const start = await addStart();
    // The token first, so that only the push is held back.
    await session.withToken(() => Promise.resolve());
    jest.useFakeTimers();
    server.slow(5_000);
    const pushed = push();
    await jest.advanceTimersByTimeAsync(1_000);
    expect(sentIds()).toEqual([[start]]);
    await expect(discard(db, start)).rejects.toThrow(CannotDiscardError);

    await jest.advanceTimersByTimeAsync(5_000);
    expect(await pushed).toBe(1);
    expect((await readActionTables(db)).crawls).toHaveLength(1);
  });

  it('an entry added while a push is under way goes in the next batch', async () => {
    const first = await addName('Ana');
    let second: string | undefined;
    const api = withPush(async (accessToken, body) => {
      second ??= await addName('Bor');
      return server.push(accessToken, body);
    });
    expect(await push(api)).toBe(2);
    expect(sentIds()).toEqual([[first], [second]]);
    expect(await readMe()).toEqual({ name: 'Bor', server_name: 'Bor', name_action_id: null });
  });
});

describe('the answers', () => {
  it('an accepted entry leaves the outbox', async () => {
    await addStart();
    await push();
    const tables = await readActionTables(db);
    expect(tables.outbox).toEqual([]);
    expect(tables.crawls).toHaveLength(1);
  });

  it('an accepted name is no longer waiting', async () => {
    await addName('Ana');
    await push();
    const { result } = await renderDataHook(db, useMe);
    await waitFor(() => expect(result.current).toMatchObject({ name: 'Ana', sendState: 'sent' }));
  });

  it('a refused entry stays with its code and reason', async () => {
    const start = await addStart();
    server.refuseNext('start-crawl', 'already_in_crawl');
    expect(await push()).toBe(1);
    expect(await outbox()).toEqual([refusedRow(start, 'already_in_crawl')]);

    const { result } = await renderDataHook(db, useCrawls);
    await waitFor(() =>
      expect(result.current).toMatchObject([
        { sendState: 'refused', refusalReason: 'You are already in a crawl' },
      ]),
    );
    expect(await push()).toBe(0);
    expect(bodies()).toHaveLength(1);
  });

  it('what depends on a refused entry is refused too and is not sent', async () => {
    const start = await addStart();
    const inBatch = await addDependent('In the batch', [start]);
    for (let i = 2; i < PUSH_MAX_ACTIONS; i += 1) await setName(db, `Name ${i}`);
    const dependent = await addDependent('Dependent', [start]);
    const unrelated = await addName('Unrelated');
    const nested = await addDependent('Nested', [dependent]);
    const throughBatch = await addDependent('Through the batch', [inBatch]);
    server.refuseNext('start-crawl', 'already_in_crawl');

    // The three refused on the device are not counted.
    expect(await push()).toBe(PUSH_MAX_ACTIONS + 1);
    expect(sentIds()).toHaveLength(2);
    expect(sentIds()[1]).toEqual([unrelated]);
    expect(await outbox()).toEqual([
      refusedRow(start, 'already_in_crawl'),
      refusedRow(inBatch, 'depends_on_refused'),
      refusedRow(dependent, 'depends_on_refused'),
      refusedRow(nested, 'depends_on_refused'),
      refusedRow(throughBatch, 'depends_on_refused'),
    ]);
  });

  it.each([
    ["the server's reason", 'The crawl is over', 'The crawl is over'],
    ['a fixed reason when the server gives none', undefined, 'The server did not accept this'],
    ['a fixed reason when the server gives an empty one', '', 'The server did not accept this'],
  ])('a refusal with a code the app does not know has %s', async (_name, reason, stored) => {
    const start = await addStart();
    const dependent = await addDependent('Dependent', [start]);
    const unrelated = await addName('Ana');
    server.refuseNextRaw('start-crawl', { code: 'too_late', reason });

    expect(await push()).toBe(3);
    expect(sentIds()).toEqual([[start, dependent, unrelated]]);
    expect(await outbox()).toEqual([
      expect.objectContaining({
        id: start,
        status: 'refused',
        refusal_code: 'too_late',
        refusal_reason: stored,
      }),
      refusedRow(dependent, 'depends_on_refused'),
    ]);
    expect(await readMe()).toEqual({ name: 'Ana', server_name: 'Ana', name_action_id: null });
    expect(await push()).toBe(0);
  });

  it('what depends on a refusal with an unknown code is refused on the device', async () => {
    const start = await addStart();
    let dependent: string | undefined;
    const api = withPush(async (accessToken, body) => {
      dependent ??= await addDependent('Dependent', [start]);
      return server.push(accessToken, body);
    });
    server.refuseNextRaw('start-crawl', { code: 'too_late' });
    expect(await push(api)).toBe(1);
    expect(sentIds()).toEqual([[start]]);
    expect(await outbox()).toEqual([
      expect.objectContaining({ id: start, refusal_code: 'too_late' }),
      refusedRow(dependent!, 'depends_on_refused'),
    ]);
  });

  it("a dependent answered in the same batch keeps the server's answer", async () => {
    const start = await addStart();
    const dependent = await addDependent('Dependent', [start]);
    let nested: string | undefined;
    const api = withPush(async (accessToken, body) => {
      if (nested) return server.push(accessToken, body);
      nested = await addDependent('Nested', [dependent]);
      return { results: [refused(start, 'already_in_crawl'), accepted(dependent)] };
    });
    await push(api);
    expect(await outboxIds()).not.toContain(dependent);
    // Its own dependent is not refused on the device either.
    expect(sentIds()).toEqual([[nested]]);
  });

  it("a refused name goes back to the server's name", async () => {
    await addName('Ana');
    await push();
    const bor = await addName('Bor');
    server.refuseNext('set-name', 'name_length');
    await push();
    expect(await readMe()).toEqual({ name: 'Ana', server_name: 'Ana', name_action_id: bor });

    const { result } = await renderDataHook(db, useMe);
    await waitFor(() =>
      expect(result.current).toMatchObject({
        name: 'Ana',
        sendState: 'refused',
        refusalReason: REFUSALS.name_length,
      }),
    );
  });

  it('a refused name goes back to the name accepted in the same batch', async () => {
    const ana = await addName('Ana');
    const bor = await addName('Bor');
    await push(
      withPush(() => Promise.resolve({ results: [accepted(ana), refused(bor, 'name_length')] })),
    );
    expect(await readMe()).toEqual({ name: 'Ana', server_name: 'Ana', name_action_id: bor });
  });

  it('an entry of a type the app does not know is sent, and its refusal is kept', async () => {
    const unknown = await addUnknown();
    await addName('Ana');
    expect(await push()).toBe(2);
    expect(bodies()[0]!.actions[0]).toMatchObject({ type: 'dance', steps: 3 });
    expect(await outbox()).toEqual([refusedRow(unknown, 'invalid_action')]);
  });

  it('an entry of a type the app does not know leaves the outbox when accepted', async () => {
    const unknown = await addUnknown();
    const api = withPush(() => Promise.resolve({ results: [accepted(unknown)] }));
    expect(await push(api)).toBe(1);
    expect(await outbox()).toEqual([]);
  });

  it('are written all together or not at all', async () => {
    await addName('Ana');
    await addStart();
    let deletes = 0;
    const breaking: Database = {
      ...db,
      transaction: (work) =>
        db.transaction((tx) =>
          work({
            ...tx,
            run: (sql, params) => {
              if (sql.startsWith('DELETE FROM outbox')) deletes += 1;
              return deletes === 2 ? Promise.reject(new Error('disk full')) : tx.run(sql, params);
            },
          }),
        ),
    };
    await expect(pushOutbox({ database: breaking, api: server, session })).rejects.toThrow('disk');
    expect(await outbox()).toMatchObject([{ status: 'waiting' }, { status: 'waiting' }]);
    expect(await readMe()).toMatchObject({ server_name: null });

    expect(await push()).toBe(2);
    expect(server.crawls.size).toBe(1);
    expect(await outbox()).toEqual([]);
  });
});

describe('a batch the server cannot read', () => {
  it('one unreadable action does not block the others', async () => {
    const name = await addName('Ana');
    const bad = await addName('Bor');
    const dependent = await addDependent('Cene', [bad]);
    const start = await addStart();
    server.rejectBatchesWith(isAction(bad));

    expect(await push()).toBe(3);
    // What depends on the bad one is not sent again.
    expect(sentIds()).toEqual([[name, bad, dependent, start], [name], [bad], [start]]);
    expect(await outbox()).toEqual([
      refusedRow(bad, 'invalid_action'),
      refusedRow(dependent, 'depends_on_refused'),
    ]);
    expect(await readMe()).toEqual({ name: 'Ana', server_name: 'Ana', name_action_id: bad });
    expect(server.crawls.size).toBe(1);
  });

  it('each action sent alone has its own sentAt', async () => {
    const bad = await addName('Ana');
    await addName('Bor');
    server.rejectBatchesWith(isAction(bad));
    const api = withPush((accessToken, body) => {
      moveClock(1_000);
      return server.push(accessToken, body);
    });
    await push(api);
    const start = Date.parse(PINNED_TIME);
    expect(bodies().map(({ sentAt }) => Date.parse(sentAt) - start)).toEqual([0, 1_000, 2_000]);
  });

  it('another error stops the pass, and the rest is still waiting', async () => {
    await addName('Ana');
    const bad = await addName('Bor');
    const failing = await addStart();
    const last = await addName('Cene');
    server.rejectBatchesWith(isAction(bad));
    const api = withPush((accessToken, body) => {
      if (body.actions[0]!.id === failing) server.offline(true);
      return server.push(accessToken, body);
    });
    await expect(push(api)).rejects.toThrow(ApiUnreachableError);
    expect(sentIds().at(-1)).toEqual([failing]);
    expect(await outbox()).toEqual([
      refusedRow(bad, 'invalid_action'),
      expect.objectContaining({ id: failing, status: 'waiting' }),
      expect.objectContaining({ id: last, status: 'waiting' }),
    ]);

    server.offline(false);
    expect(await push()).toBe(2);
    expect(server.crawls.size).toBe(1);
  });

  it.each([null, 'signature_invalid' as const, 'malformed_request' as const])(
    'a 400 with code %s leaves everything and rejects',
    async (code) => {
      const ids = [await addName('Ana'), await addStart()];
      const error = new ApiResponseError(400, code);
      server.failNext('push', error);
      await expect(push()).rejects.toBe(error);
      expect(sentIds()).toEqual([ids]);
      expect(await outbox()).toMatchObject(ids.map((id) => ({ id, status: 'waiting' })));
    },
  );

  it('a 400 with no code to an action sent alone stops the pass', async () => {
    const bad = await addName('Ana');
    const failing = await addStart();
    const last = await addName('Bor');
    server.rejectBatchesWith(isAction(bad));
    const error = new ApiResponseError(400, null);
    const api = withPush((accessToken, body) => {
      if (body.actions[0]!.id === failing) server.failNext('push', error);
      return server.push(accessToken, body);
    });
    await expect(push(api)).rejects.toBe(error);
    expect(sentIds()).toEqual([[bad, failing, last], [bad], [failing]]);
    expect(await outbox()).toEqual([
      refusedRow(bad, 'invalid_action'),
      expect.objectContaining({ id: failing, status: 'waiting' }),
      expect.objectContaining({ id: last, status: 'waiting' }),
    ]);
  });

  it('a 400 to another call than the push refuses nothing', async () => {
    await addName('Ana');
    server.failNext('challenge', new ApiResponseError(400, 'invalid_request'));
    await expect(push()).rejects.toMatchObject({ status: 400 });
    expect(bodies()).toEqual([]);
    expect(await outbox()).toMatchObject([{ status: 'waiting' }]);
  });
});

describe('an answer that cannot be used', () => {
  let waiting: string[];

  beforeEach(async () => {
    waiting = [await addName('Ana'), await addStart()];
  });

  async function expectNothingApplied(api: SyncApi, error: object) {
    const { me, crawls, members } = await readActionTables(db);
    const thrown = await push(api).catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(ApiResponseError);
    expect(thrown).toMatchObject(error);
    expect(await readActionTables(db)).toMatchObject({ me, crawls, members });
    expect((await outbox()).map(({ id, status }) => [id, status])).toEqual(
      waiting.map((id) => [id, 'waiting']),
    );
  }

  it('a 500 leaves everything and rejects', async () => {
    server.failNext('push', new ApiResponseError(500, null));
    await expectNothingApplied(server, { status: 500 });
    expect(bodies()).toHaveLength(1);
  });

  it.each([
    [500, 'internal_error'],
    [413, 'body_too_large'],
    [404, 'not_found'],
  ] as const)('a %d with code %s leaves everything and rejects', async (status, code) => {
    server.failNext('push', new ApiResponseError(status, code));
    await expectNothingApplied(server, { status, code });
    expect(bodies()).toHaveLength(1);
  });

  it('an answer with an unknown status leaves everything and rejects', async () => {
    const results = [accepted(waiting[0]!), { id: waiting[1]!, status: 'postponed' }];
    const fetchImpl = jest.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        text: () => Promise.resolve(JSON.stringify({ results })),
      } as Response),
    );
    const http = createHttpApi('http://localhost:3000', { fetchImpl });
    await expectNothingApplied(withPush(http.push), { status: 200, code: null });
  });

  it.each<[string, (results: ActionResult[]) => ActionResult[]]>([
    ['misses an action', (results) => results.slice(1)],
    ['has one too many', (results) => [...results, results[0]!]],
    ['is in another order', (results) => [...results].reverse()],
    ['names another action', (results) => [accepted(newId()), ...results.slice(1)]],
  ])('an answer that %s leaves everything and rejects', async (_name, change) => {
    const api = withPush(() => Promise.resolve({ results: change(waiting.map(accepted)) }));
    await expectNothingApplied(api, { status: 200, code: null });
  });
});
