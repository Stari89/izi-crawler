import type { ApiErrorCode } from '@izi-crawler/shared';

import type { CallOutcome } from './app/app-data';
import { changeVenue, undoCheckIn } from './check-in-changes';
import type { Database } from './db/types';
import type { SyncApi } from './sync/api';
import { createDeviceDatabase } from './testing/device-database';

jest.mock('expo-crypto', () => jest.requireActual('./testing/expo-crypto-node'));

const CRAWL = '00000000-0000-7000-8000-000000000001';
const CHECK_IN = '00000000-0000-7000-8000-000000000002';
const LIPA = '00000000-0000-7000-8000-000000000003';
const MINE = '00000000-0000-7000-8000-000000000004';

// An `AppData.call` that answers `outcome`, and what the API was asked.
function appDataThat(outcome: CallOutcome<unknown>) {
  const asked: unknown[] = [];
  const api = {
    undoCheckIn: async (token: string, crawlId: string, checkInId: string) => {
      asked.push({ call: 'undoCheckIn', token, crawlId, checkInId });
      return {};
    },
    changeVenue: async (token: string, crawlId: string, checkInId: string, body: unknown) => {
      asked.push({ call: 'changeVenue', token, crawlId, checkInId, body });
      return {};
    },
  } as unknown as SyncApi;
  const call = jest.fn(async (make: (api: SyncApi, token: string) => Promise<unknown>) => {
    await make(api, 't1');
    return outcome;
  });
  return { appData: { call } as never, asked, call };
}

const ok = (synced: boolean): CallOutcome<unknown> => ({ kind: 'ok', value: {}, synced });
const refusedWith = (status: number, code: ApiErrorCode | null): CallOutcome<never> => ({
  kind: 'refused',
  status,
  code,
});

// What both make of an answer that is not their own.
const COMMON: [CallOutcome<unknown>, string][] = [
  [{ kind: 'off' }, 'off'],
  [{ kind: 'unreached' }, 'unreached'],
  [refusedWith(403, 'not_yours'), 'not-yours'],
  [refusedWith(404, 'crawl_not_found'), 'not-found'],
  [refusedWith(409, 'crawl_ended'), 'ended'],
  [refusedWith(409, 'try_again'), 'try-again'],
  [refusedWith(400, 'invalid_request'), 'failed'],
  [refusedWith(500, null), 'failed'],
];

describe('undoing a check-in', () => {
  it('asks the server once, with the token it is given, and with a sync after', async () => {
    const { appData, asked, call } = appDataThat(ok(true));
    await expect(undoCheckIn(appData, CRAWL, CHECK_IN)).resolves.toBe('undone');
    expect(asked).toEqual([
      { call: 'undoCheckIn', token: 't1', crawlId: CRAWL, checkInId: CHECK_IN },
    ]);
    // No `thenSync: false`: the feed brings the change.
    expect(call.mock.calls[0]).toHaveLength(1);
  });

  it.each<[CallOutcome<unknown>, string]>([
    [ok(false), 'undone-unseen'],
    // Someone undid it already: it is done.
    [refusedWith(409, 'check_in_gone'), 'gone'],
    // Codes of the other call are no outcome of this one.
    [refusedWith(409, 'too_many_changes'), 'failed'],
    [refusedWith(409, 'place_taken'), 'failed'],
    ...COMMON,
  ])('%j is %s', async (outcome, expected) => {
    const { appData, call } = appDataThat(outcome);
    await expect(undoCheckIn(appData, CRAWL, CHECK_IN)).resolves.toBe(expected);
    // Never sent again by itself.
    expect(call).toHaveBeenCalledTimes(1);
  });
});

describe('changing a venue', () => {
  let database: Database;

  beforeEach(async () => {
    ({ db: database } = await createDeviceDatabase());
    await database.run(
      "INSERT INTO crawls (id, started_at) VALUES (?, '2026-12-31T18:00:00.000Z')",
      [CRAWL],
    );
    await database.run(
      `INSERT INTO crawl_places (id, crawl_id, name, lat, lng, accuracy_m, source)
       VALUES (?, ?, 'Gostilna Lipa', 46.05, 14.5, 12, 'user')`,
      [LIPA, CRAWL],
    );
    // A place of the person's own that the server has not got.
    await database.run(
      `INSERT INTO crawl_places (id, crawl_id, name, source, pending_action_id)
       VALUES (?, ?, 'Pet klobukov', 'user', 'action-1')`,
      [MINE, CRAWL],
    );
  });

  afterEach(() => database.close());

  const change = (appData: never, place: { placeId: string } | { name: string }) =>
    changeVenue(appData, database, { crawlId: CRAWL, checkInId: CHECK_IN, place });
  // The place as it is sent: the device holds a position and an accuracy for it, and sends none.
  const lipa = { id: LIPA, name: 'Gostilna Lipa', lat: null, lng: null, accuracyM: null };

  it('a place the server has is sent by its ID and name with no position, once, with a sync after', async () => {
    const { appData, asked, call } = appDataThat(ok(true));
    await expect(change(appData, { placeId: LIPA })).resolves.toBe('changed');
    expect(asked).toEqual([
      {
        call: 'changeVenue',
        token: 't1',
        crawlId: CRAWL,
        checkInId: CHECK_IN,
        body: { place: lipa },
      },
    ]);
    expect(call.mock.calls[0]).toHaveLength(1);
  });

  it('a new name is a new place with no position: the server gives it the one the stop had', async () => {
    const { appData, asked } = appDataThat(ok(true));
    await change(appData, { name: '  Pri Zori ' });
    expect(asked).toMatchObject([
      {
        body: {
          place: {
            id: expect.stringMatching(/^[0-9a-f-]{36}$/),
            name: 'Pri Zori',
            lat: null,
            lng: null,
            accuracyM: null,
          },
        },
      },
    ]);
  });

  it('a name the crawl has a place for is that place, whatever its capitals', async () => {
    const { appData, asked } = appDataThat(ok(true));
    await expect(change(appData, { name: ' gostilna LIPA ' })).resolves.toBe('changed');
    expect(asked).toMatchObject([{ body: { place: lipa } }]);
    expect(asked).toHaveLength(1);
  });

  it.each<[string, { placeId: string } | { name: string }]>([
    ['by its ID', { placeId: MINE }],
    ['by its name', { name: 'Pet klobukov' }],
    ['by its name in other capitals', { name: 'pet KLOBUKOV' }],
  ])(
    'a place that is only on this device, %s, is "place-waits", and nothing is sent',
    async (_how, place) => {
      const { appData, asked, call } = appDataThat(ok(true));
      await expect(change(appData, place)).resolves.toBe('place-waits');
      expect(call).not.toHaveBeenCalled();
      expect(asked).toEqual([]);
    },
  );

  it('writes nothing on the device', async () => {
    const { appData } = appDataThat(ok(true));
    await change(appData, { name: 'Pri Zori' });
    expect(await database.all('SELECT id FROM crawl_places ORDER BY id')).toEqual([
      { id: LIPA },
      { id: MINE },
    ]);
    expect(await database.all('SELECT id FROM outbox')).toEqual([]);
  });

  it('a place the device does not hold, or holds for another crawl, sends nothing', async () => {
    const { appData, call } = appDataThat(ok(true));
    await expect(change(appData, { placeId: CHECK_IN })).resolves.toBe('no-place');
    await expect(
      changeVenue(appData, database, {
        crawlId: CHECK_IN,
        checkInId: CHECK_IN,
        place: { placeId: LIPA },
      }),
    ).resolves.toBe('no-place');
    expect(call).not.toHaveBeenCalled();
  });

  it('a name that is no name rejects, and sends nothing', async () => {
    const { appData, call } = appDataThat(ok(true));
    await expect(change(appData, { name: '   ' })).rejects.toThrow();
    await expect(change(appData, { name: 'x'.repeat(61) })).rejects.toThrow();
    expect(call).not.toHaveBeenCalled();
  });

  it.each<[CallOutcome<unknown>, string]>([
    [ok(false), 'changed-unseen'],
    // Not done: the stop may still be there through its other check-ins.
    [refusedWith(409, 'check_in_gone'), 'stop-changed'],
    [refusedWith(409, 'too_many_changes'), 'too-many'],
    [refusedWith(409, 'place_taken'), 'place-taken'],
    ...COMMON,
  ])('%j is %s', async (outcome, expected) => {
    const { appData, call } = appDataThat(outcome);
    await expect(change(appData, { placeId: LIPA })).resolves.toBe(expected);
    // Never sent again by itself.
    expect(call).toHaveBeenCalledTimes(1);
  });
});
