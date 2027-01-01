import type { ApiErrorCode } from '@izi-crawler/shared';
import { waitFor } from '@testing-library/react-native';

import type { CallOutcome } from './app/app-data';
import { resetClock } from './clock';
import { answerJoinRequest, useRequestsToAnswer } from './crawl-join-requests';
import { startCrawlKind } from './crawls';
import type { Database } from './db/types';
import type { Identity } from './identity/identity';
import { resetIdSource } from './ids';
import type { SyncApi } from './sync/api';
import {
  createDeviceDatabase,
  pinClockAndIds,
  PINNED_TIME,
  renderDataHook,
} from './testing/device-database';

jest.mock('expo-crypto', () => jest.requireActual('./testing/expo-crypto-node'));

let db: Database;
let identity: Identity;

beforeEach(async () => {
  pinClockAndIds();
  ({ db, identity } = await createDeviceDatabase());
});

afterEach(async () => {
  resetClock();
  resetIdSource();
  await db.close();
});

const CRAWL = 'c1';
const at = (minutes: number) => new Date(Date.parse(PINNED_TIME) + minutes * 60_000).toISOString();

// The crawl with this device's person in it, and two requests: Dora's, and Edo's, who was
// removed earlier. Edo asked first.
async function crawlWith(me: { isAdmin: boolean }, letsIn: 'admins' | 'members' | null) {
  await db.run('INSERT INTO crawls (id, started_at) VALUES (?, ?)', [CRAWL, PINNED_TIME]);
  await db.run(
    `INSERT INTO crawl_members (crawl_id, person_id, name, is_admin, joined_at)
     VALUES (?, ?, 'Ana', ?, ?)`,
    [CRAWL, identity.personId, me.isAdmin ? 1 : 0, PINNED_TIME],
  );
  if (letsIn !== null) {
    await db.run(
      "INSERT INTO crawl_details (crawl_id, invite_code, lets_in) VALUES (?, 'K7P2QX', ?)",
      [CRAWL, letsIn],
    );
  }
  await insertRequest('dora', 'Dora', at(2), false);
  await insertRequest('edo', 'Edo', at(1), true);
}

const insertRequest = (
  id: string,
  name: string,
  askedAt: string,
  removedEarlier: boolean,
  crawlId = CRAWL,
) =>
  db.run(
    `INSERT INTO crawl_join_requests (id, crawl_id, name, asked_at, removed_earlier)
     VALUES (?, ?, ?, ?, ?)`,
    [id, crawlId, name, askedAt, removedEarlier ? 1 : 0],
  );

const DORA = {
  id: 'dora',
  crawlId: CRAWL,
  name: 'Dora',
  askedAt: at(2),
  removedEarlier: false,
};
const EDO = { id: 'edo', crawlId: CRAWL, name: 'Edo', askedAt: at(1), removedEarlier: true };

describe('useRequestsToAnswer', () => {
  const render = () => renderDataHook(db, () => useRequestsToAnswer(CRAWL));

  it('an admin gets every request, oldest first, whoever lets people in', async () => {
    await crawlWith({ isAdmin: true }, 'admins');
    const { result } = await render();
    await waitFor(() => expect(result.current).toEqual([EDO, DORA]));
  });

  it('an admin gets them before the details have come', async () => {
    await crawlWith({ isAdmin: true }, null);
    const { result } = await render();
    await waitFor(() => expect(result.current).toEqual([EDO, DORA]));
  });

  it('a plain member gets none where only admins let people in, though the device holds them', async () => {
    await crawlWith({ isAdmin: false }, 'admins');
    const { result } = await render();
    await waitFor(() => expect(result.current).toEqual([]));
    expect(await db.all('SELECT id FROM crawl_join_requests')).toHaveLength(2);
  });

  it('a plain member gets them where any member lets people in, but never someone removed earlier', async () => {
    await crawlWith({ isAdmin: false }, 'members');
    const { result } = await render();
    await waitFor(() => expect(result.current).toEqual([DORA]));
    // It follows the setting, the role and the requests.
    await db.run("UPDATE crawl_details SET lets_in = 'admins'");
    await waitFor(() => expect(result.current).toEqual([]));
    await db.run('UPDATE crawl_members SET is_admin = 1');
    await waitFor(() => expect(result.current).toEqual([EDO, DORA]));
    await db.run("DELETE FROM crawl_join_requests WHERE id = 'edo'");
    await waitFor(() => expect(result.current).toEqual([DORA]));
  });

  it('a plain member gets none before the details have come, or for a value it does not know', async () => {
    await crawlWith({ isAdmin: false }, null);
    const { result } = await render();
    await waitFor(() => expect(result.current).toEqual([]));
    await db.run(
      "INSERT INTO crawl_details (crawl_id, invite_code, lets_in) VALUES (?, 'K7P2QX', 'a-later-value')",
      [CRAWL],
    );
    // The query has run on the unknown value when it follows the role there and back.
    await db.run('UPDATE crawl_members SET is_admin = 1');
    await waitFor(() => expect(result.current).toEqual([EDO, DORA]));
    await db.run('UPDATE crawl_members SET is_admin = 0');
    await waitFor(() => expect(result.current).toEqual([]));
  });

  it('gives none for an ended crawl, for a crawl the person is not in, and never another crawl’s', async () => {
    await crawlWith({ isAdmin: true }, 'members');
    // Another crawl this person is an admin of, with a request of its own.
    await db.run("INSERT INTO crawls (id, started_at) VALUES ('c2', ?)", [PINNED_TIME]);
    await db.run(
      `INSERT INTO crawl_members (crawl_id, person_id, name, is_admin, joined_at)
       VALUES ('c2', ?, 'Ana', 1, ?)`,
      [identity.personId, PINNED_TIME],
    );
    await insertRequest('fani', 'Fani', at(3), false, 'c2');
    const { result } = await render();
    await waitFor(() => expect(result.current).toEqual([EDO, DORA]));
    await db.run('UPDATE crawls SET ended_at = ?', [at(5)]);
    await waitFor(() => expect(result.current).toEqual([]));
    await db.run('UPDATE crawls SET ended_at = NULL');
    await waitFor(() => expect(result.current).toHaveLength(2));
    await db.run("UPDATE crawl_members SET person_id = 'someone-else'");
    await waitFor(() => expect(result.current).toEqual([]));
  });

  it('gives none for a crawl the person left, though the device kept its requests and their member row', async () => {
    await crawlWith({ isAdmin: true }, 'members');
    const { result } = await render();
    await waitFor(() => expect(result.current).toEqual([EDO, DORA]));
    await db.run('UPDATE crawls SET left_at = ?', [at(5)]);
    await waitFor(() => expect(result.current).toEqual([]));
    expect(await db.all('SELECT id FROM crawl_join_requests')).toHaveLength(2);
    expect(await db.all('SELECT person_id FROM crawl_members')).toEqual([
      { person_id: identity.personId },
    ]);
  });
});

describe('answerJoinRequest', () => {
  // An `AppData` whose `call` answers `outcome`, and what the API was given.
  function appDataThat(outcome: CallOutcome<unknown>) {
    const sent: unknown[] = [];
    const api = {
      answerJoinRequest: async (token: string, crawlId: string, requestId: string, body: unknown) =>
        sent.push({ token, crawlId, requestId, body }),
    } as unknown as SyncApi;
    const call = jest.fn(
      async (make: (api: SyncApi, token: string) => Promise<unknown>, opts?: object) => {
        await make(api, 't1');
        return opts === undefined ? outcome : ({ kind: 'off' } as const);
      },
    );
    return { appData: { call } as never, sent };
  }
  const refusedWith = (status: number, code: ApiErrorCode | null): CallOutcome<unknown> => ({
    kind: 'refused',
    status,
    code,
  });

  it('sends the answer for the request of the crawl, and a sync follows it', async () => {
    const { appData, sent } = appDataThat({ kind: 'ok', value: {}, synced: true });
    await expect(answerJoinRequest(appData, CRAWL, 'r1', 'let-in')).resolves.toBe('done');
    await expect(answerJoinRequest(appData, CRAWL, 'r2', 'decline')).resolves.toBe('done');
    expect(sent).toEqual([
      { token: 't1', crawlId: CRAWL, requestId: 'r1', body: { answer: 'let-in' } },
      { token: 't1', crawlId: CRAWL, requestId: 'r2', body: { answer: 'decline' } },
    ]);
  });

  it.each([
    [{ kind: 'ok', value: {}, synced: false } as const, 'done-unseen'],
    [refusedWith(409, 'request_gone'), 'gone'],
    [refusedWith(409, 'crawl_ended'), 'ended'],
    [refusedWith(403, 'not_admin'), 'not-allowed'],
    [refusedWith(404, 'crawl_not_found'), 'not-found'],
    [refusedWith(409, 'try_again'), 'try-again'],
    [refusedWith(400, 'invalid_request'), 'failed'],
    [refusedWith(500, null), 'failed'],
    [{ kind: 'off' } as const, 'off'],
    [{ kind: 'unreached' } as const, 'unreached'],
  ])('%j is %s', async (outcome, expected) => {
    const { appData } = appDataThat(outcome);
    await expect(answerJoinRequest(appData, CRAWL, 'r1', 'let-in')).resolves.toBe(expected);
  });
});

describe('a start that is discarded', () => {
  it("takes the crawl's requests with it", async () => {
    await insertRequest('dora', 'Dora', at(1), false);
    await insertRequest('fani', 'Fani', at(2), false, 'c2');
    await db.transaction((tx) =>
      startCrawlKind.discard(tx, {
        id: 'a1',
        type: 'start-crawl',
        happenedAt: PINNED_TIME,
        crawlId: CRAWL,
      }),
    );
    expect(await db.all('SELECT id FROM crawl_join_requests')).toEqual([{ id: 'fani' }]);
  });
});
