import type { ApiErrorCode } from '@izi-crawler/shared';
import { waitFor } from '@testing-library/react-native';

import type { CallOutcome } from './app/app-data';
import { resetClock } from './clock';
import type { Database } from './db/types';
import { resetIdSource } from './ids';
import { askToJoin, cancelJoinRequest, lookUpInvite, useMyJoinRequest } from './join-requests';
import { setName } from './me';
import type { SyncApi } from './sync/api';
import {
  createDeviceDatabase,
  pinClockAndIds,
  PINNED_TIME,
  renderDataHook,
} from './testing/device-database';

jest.mock('expo-crypto', () => jest.requireActual('./testing/expo-crypto-node'));

let db: Database;

beforeEach(async () => {
  pinClockAndIds();
  ({ db } = await createDeviceDatabase());
});

afterEach(async () => {
  resetClock();
  resetIdSource();
  await db.close();
});

const CRAWL = { name: 'Stag', startedAt: PINNED_TIME, startedByName: 'Ana', memberCount: 2 };

// An `AppData` whose `call` answers `outcome`, and what the API was given.
function appDataThat(outcome: CallOutcome<unknown>, syncNow = async () => true) {
  const sent: unknown[] = [];
  const api = {
    lookUpInvite: async (token: string, body: unknown) => sent.push({ lookUp: body, token }),
    askToJoin: async (token: string, body: unknown) => sent.push({ ask: body, token }),
    cancelJoinRequest: async (token: string, id: string) => sent.push({ cancel: id, token }),
  } as unknown as SyncApi;
  const call = jest.fn(
    async (make: (api: SyncApi, token: string) => Promise<unknown>, opts?: object) => {
      void opts;
      await make(api, 't1');
      return outcome;
    },
  );
  const sync = jest.fn(syncNow);
  return { appData: { call, syncNow: sync } as never, sent, call, sync };
}

const ok = (value: unknown, synced: boolean): CallOutcome<unknown> => ({
  kind: 'ok',
  value,
  synced,
});
const refusedWith = (status: number, code: ApiErrorCode | null): CallOutcome<unknown> => ({
  kind: 'refused',
  status,
  code,
});

describe('lookUpInvite', () => {
  it('asks with the code and no sync after, and gives what the server said of the crawl', async () => {
    const { appData, sent, call } = appDataThat(ok({ crawl: CRAWL }, false));
    await expect(lookUpInvite(appData, 'K7P2QX')).resolves.toEqual({ kind: 'found', crawl: CRAWL });
    expect(sent).toEqual([{ lookUp: { code: 'K7P2QX' }, token: 't1' }]);
    expect(call.mock.calls[0]![1]).toEqual({ thenSync: false });
  });

  it.each([
    [refusedWith(404, 'invite_not_found'), 'not-found'],
    [refusedWith(429, 'too_many_tries'), 'too-many-tries'],
    [refusedWith(400, 'invalid_request'), 'failed'],
    [refusedWith(500, null), 'failed'],
    [{ kind: 'off' } as const, 'off'],
    [{ kind: 'unreached' } as const, 'unreached'],
  ])('%j is %s', async (outcome, kind) => {
    await expect(lookUpInvite(appDataThat(outcome).appData, 'K7P2QX')).resolves.toEqual({ kind });
  });
});

describe('askToJoin', () => {
  it('asks with a new request ID and the code', async () => {
    const { appData, sent } = appDataThat(ok({}, true));
    await expect(askToJoin(appData, db, 'K7P2QX')).resolves.toBe('asked');
    await expect(askToJoin(appData, db, 'K7P2QX')).resolves.toBe('asked');
    const ids = sent.map((one) => (one as { ask: { requestId: string } }).ask.requestId);
    expect(sent[0]).toEqual({ ask: { requestId: ids[0], code: 'K7P2QX' }, token: 't1' });
    expect(ids[0]).not.toBe(ids[1]);
  });

  it('says when the request is made and not on the device yet', async () => {
    await expect(askToJoin(appDataThat(ok({}, false)).appData, db, 'K7P2QX')).resolves.toBe(
      'asked-unseen',
    );
  });

  it.each([
    [refusedWith(404, 'invite_not_found'), 'not-found'],
    [refusedWith(429, 'too_many_tries'), 'too-many-tries'],
    [refusedWith(409, 'name_required'), 'name-missing'],
    [refusedWith(409, 'already_in_crawl'), 'in-crawl'],
    [refusedWith(409, 'request_open'), 'waiting-elsewhere'],
    [refusedWith(409, 'requests_full'), 'full'],
    [refusedWith(409, 'try_again'), 'try-again'],
    [refusedWith(400, 'invalid_request'), 'failed'],
    [refusedWith(500, null), 'failed'],
    [{ kind: 'off' } as const, 'off'],
    [{ kind: 'unreached' } as const, 'unreached'],
  ])('%j is %s', async (outcome, expected) => {
    await expect(askToJoin(appDataThat(outcome).appData, db, 'K7P2QX')).resolves.toBe(expected);
  });

  it('sends a name that waits first, and asks only once the server has taken it', async () => {
    await setName(db, 'Ana');
    // The sync that sends it.
    const sends = async () => {
      await db.run('DELETE FROM outbox');
      return true;
    };
    const { appData, sent, sync } = appDataThat(ok({}, true), sends);
    await expect(askToJoin(appData, db, 'K7P2QX')).resolves.toBe('asked');
    expect(sync).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(1);
  });

  it('asks nothing while the name still waits after the sync', async () => {
    await setName(db, 'Ana');
    const { appData, sent } = appDataThat(ok({}, true), async () => false);
    await expect(askToJoin(appData, db, 'K7P2QX')).resolves.toBe('name-not-sent');
    expect(sent).toEqual([]);
  });

  it('runs no sync first when no name waits', async () => {
    const { appData, sync } = appDataThat(ok({}, true));
    await askToJoin(appData, db, 'K7P2QX');
    expect(sync).not.toHaveBeenCalled();
  });
});

describe('cancelJoinRequest', () => {
  it.each([
    [ok(undefined, true), 'gone'],
    [ok(undefined, false), 'gone-unseen'],
    [refusedWith(409, 'try_again'), 'try-again'],
    [refusedWith(500, null), 'failed'],
    [{ kind: 'off' } as const, 'off'],
    [{ kind: 'unreached' } as const, 'unreached'],
  ])('%j is %s', async (outcome, expected) => {
    const { appData, sent } = appDataThat(outcome);
    await expect(cancelJoinRequest(appData, 'r1')).resolves.toBe(expected);
    expect(sent).toEqual([{ cancel: 'r1', token: 't1' }]);
  });
});

describe('useMyJoinRequest', () => {
  const insert = (status: string, answeredBy: string) =>
    db.run(
      `INSERT INTO my_join_request
         (id, crawl_id, code, crawl_name, crawl_started_at, started_by_name, member_count,
          answered_by, status, asked_at)
       VALUES ('r1', 'c1', 'K7P2QX', 'Stag', ?, 'Ana', 3, ?, ?, ?)`,
      [PINNED_TIME, answeredBy, status, PINNED_TIME],
    );

  it('is null with no request, and follows the row', async () => {
    const { result } = await renderDataHook(db, () => useMyJoinRequest());
    await waitFor(() => expect(result.current).toBeNull());
    await insert('waiting', 'members');
    await waitFor(() =>
      expect(result.current).toEqual({
        id: 'r1',
        crawlId: 'c1',
        code: 'K7P2QX',
        crawlName: 'Stag',
        crawlStartedAt: PINNED_TIME,
        startedByName: 'Ana',
        memberCount: 3,
        answeredBy: 'members',
        status: 'waiting',
        askedAt: PINNED_TIME,
        inCrawl: false,
      }),
    );
    // Let in: the crawl is on the device, and on.
    await db.run("INSERT INTO crawls (id, started_at) VALUES ('c1', ?)", [PINNED_TIME]);
    await waitFor(() => expect(result.current).toMatchObject({ inCrawl: true }));
    await db.run("UPDATE crawls SET ended_at = ? WHERE id = 'c1'", [PINNED_TIME]);
    await waitFor(() => expect(result.current).toMatchObject({ inCrawl: false }));
    await db.run('DELETE FROM my_join_request');
    await waitFor(() => expect(result.current).toBeNull());
  });

  it('is not in a crawl the person left, though they were let in and it is still on', async () => {
    await insert('let-in', 'admins');
    await db.run("INSERT INTO crawls (id, started_at, left_at) VALUES ('c1', ?, ?)", [
      PINNED_TIME,
      PINNED_TIME,
    ]);
    const { result } = await renderDataHook(db, () => useMyJoinRequest());
    await waitFor(() => expect(result.current).toMatchObject({ status: 'let-in' }));
    expect(result.current).toMatchObject({ inCrawl: false });
  });

  it('takes who answers as the admins when it does not know the value', async () => {
    await insert('declined', 'a-later-value');
    const { result } = await renderDataHook(db, () => useMyJoinRequest());
    await waitFor(() => expect(result.current).toMatchObject({ answeredBy: 'admins' }));
  });
});
