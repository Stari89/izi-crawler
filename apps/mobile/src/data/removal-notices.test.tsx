import { act, waitFor } from '@testing-library/react-native';

import { resetClock } from './clock';
import type { Database } from './db/types';
import { resetIdSource } from './ids';
import { closeRemovalNotice, useRemovalNotices } from './removal-notices';
import { createDeviceDatabase, pinClockAndIds, renderDataHook } from './testing/device-database';

jest.mock('expo-crypto', () => jest.requireActual('./testing/expo-crypto-node'));

const STAG = '00000000-0000-7000-8000-0000000c0001';
const HEN = '00000000-0000-7000-8000-0000000c0002';
const STARTED = '2026-12-31T18:00:00.000Z';
const at = (hour: number) => `2026-12-31T${hour}:00:00.000Z`;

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

const removed = (crawlId: string, removedAt: string, name: string | null = null) =>
  db.run(
    `INSERT INTO removal_notices (crawl_id, removed_at, crawl_name, crawl_started_at)
     VALUES (?, ?, ?, ?)`,
    [crawlId, removedAt, name, STARTED],
  );

it('gives the notices newest first, with the crawl as it was named then', async () => {
  await removed(STAG, at(19), 'Stag night');
  await removed(HEN, at(20));
  const { result } = await renderDataHook(db, useRemovalNotices);
  await waitFor(() =>
    expect(result.current).toEqual([
      { crawlId: HEN, crawlName: null, crawlStartedAt: STARTED, removedAt: at(20) },
      { crawlId: STAG, crawlName: 'Stag night', crawlStartedAt: STARTED, removedAt: at(19) },
    ]),
  );
});

it('shows one notice for a crawl the person was removed from twice: the last', async () => {
  await removed(STAG, at(19));
  await removed(STAG, at(21));
  const { result } = await renderDataHook(db, useRemovalNotices);
  await waitFor(() => expect(result.current).toMatchObject([{ removedAt: at(21) }]));
});

it('closing closes every notice of that crawl, and only of that crawl, and shows at once', async () => {
  await removed(STAG, at(19));
  await removed(STAG, at(21));
  await removed(HEN, at(20));
  const { result } = await renderDataHook(db, useRemovalNotices);
  await waitFor(() => expect(result.current).toHaveLength(2));
  await act(() => closeRemovalNotice(db, STAG));
  await waitFor(() => expect(result.current).toMatchObject([{ crawlId: HEN }]));
  expect(await db.all('SELECT crawl_id, closed FROM removal_notices ORDER BY removed_at')).toEqual([
    { crawl_id: STAG, closed: 1 },
    { crawl_id: HEN, closed: 0 },
    { crawl_id: STAG, closed: 1 },
  ]);
});

it('a later removal from a crawl whose notice was closed shows', async () => {
  await removed(STAG, at(19));
  await closeRemovalNotice(db, STAG);
  const { result } = await renderDataHook(db, useRemovalNotices);
  await waitFor(() => expect(result.current).toEqual([]));
  await act(() => removed(STAG, at(21)));
  await waitFor(() => expect(result.current).toMatchObject([{ removedAt: at(21) }]));
});

it('shows none for a crawl the device holds: the person was let back in', async () => {
  await removed(STAG, at(19));
  const { result } = await renderDataHook(db, useRemovalNotices);
  await waitFor(() => expect(result.current).toHaveLength(1));
  await act(() => db.run('INSERT INTO crawls (id, started_at) VALUES (?, ?)', [STAG, STARTED]));
  await waitFor(() => expect(result.current).toEqual([]));
});
