import type { Action, CheckInAction } from '@izi-crawler/shared';
import { act, waitFor } from '@testing-library/react-native';

import { checkIn } from '../check-ins';
import { nowIso, resetClock } from '../clock';
import { startCrawl } from '../crawls';
import type { Database } from '../db/types';
import { newId, resetIdSource } from '../ids';
import { setName } from '../me';
import {
  createDeviceDatabase,
  pinClockAndIds,
  PINNED_TIME,
  readActionTables,
  refuseEntry,
  renderDataHook,
} from '../testing/device-database';
import { crawlOf } from './entries';
import { CannotDiscardError, discard, enqueue, hasWaiting, nextBatch, useOutbox } from './outbox';

jest.mock('expo-crypto', () => jest.requireActual('../testing/expo-crypto-node'));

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

async function add(name: string, dependsOn?: string[]): Promise<string> {
  const id = newId();
  const action: Action = { id, type: 'set-name', happenedAt: nowIso(), name, dependsOn };
  await db.transaction((tx) => enqueue(tx, action));
  return id;
}

const ids = async () => (await nextBatch(db, 50)).map((entry) => entry.id);
const markSent = (id: string) =>
  db.run('UPDATE outbox SET first_sent_at = ? WHERE id = ?', [PINNED_TIME, id]);

async function addStart(): Promise<string> {
  await startCrawl(db);
  return (await ids()).at(-1)!;
}

describe('enqueue', () => {
  it('stores the action as it will be sent, with dependsOn only when there is one', async () => {
    const first = await add('Ana', []);
    const second = await add('Bor', [first]);
    const [a, b] = await nextBatch(db, 50);
    expect(a).toEqual({
      seq: 1,
      id: first,
      type: 'set-name',
      action: { id: first, type: 'set-name', happenedAt: PINNED_TIME, name: 'Ana' },
      dependsOn: [],
      status: 'waiting',
      refusalCode: null,
      refusalReason: null,
      firstSentAt: null,
      createdAt: PINNED_TIME,
    });
    expect(a!.action).not.toHaveProperty('dependsOn');
    expect(b).toMatchObject({ id: second, dependsOn: [first], action: { dependsOn: [first] } });
  });

  it('refuses an action that does not fit its schema', async () => {
    await expect(add('')).rejects.toMatchObject({ issues: [{ path: ['name'] }] });
    expect(await ids()).toEqual([]);
  });

  it('refuses an action the server would refuse: a key it does not have, too many dependsOn', async () => {
    const action = { id: newId(), type: 'set-name', happenedAt: nowIso(), name: 'Ana' } as const;
    const withKey = { ...action, nickname: 'A' } as Action;
    await expect(db.transaction((tx) => enqueue(tx, withKey))).rejects.toMatchObject({
      issues: [{ code: 'unrecognized_keys' }],
    });
    const eleven = Array.from({ length: 11 }, () => newId());
    await expect(add('Ana', eleven)).rejects.toMatchObject({ issues: [{ path: ['dependsOn'] }] });
    expect(await ids()).toEqual([]);
    await add('Ana', eleven.slice(0, 10));
    expect(await ids()).toHaveLength(1);
  });
});

describe('the crawl an action belongs to', () => {
  const CRAWL = '00000000-0000-7000-8000-0000000c0001';
  const OTHER = '00000000-0000-7000-8000-0000000c0002';
  const envelope = () => ({ id: newId(), happenedAt: nowIso() });
  const checkInInto = (crawlId: string, dependsOn?: string[]): CheckInAction => ({
    ...envelope(),
    type: 'check-in',
    dependsOn,
    crawlId,
    checkInId: newId(),
    place: { id: newId(), name: 'Pri Mari', lat: null, lng: null, accuracyM: null },
    after: null,
  });

  it("crawlOf: a check-in's crawl; none for a name, and none for a crawl's start", () => {
    expect(crawlOf(checkInInto(CRAWL))).toBe(CRAWL);
    expect(crawlOf(checkInInto(OTHER))).toBe(OTHER);
    expect(crawlOf({ ...envelope(), type: 'set-name', name: 'Ana' })).toBeNull();
    // The start is the crawl itself: no feed can take away a crawl the server never heard of.
    expect(crawlOf({ ...envelope(), type: 'start-crawl', crawlId: CRAWL })).toBeNull();
  });

  it('enqueue writes it next to the entry', async () => {
    const start: Action = { ...envelope(), type: 'start-crawl', crawlId: CRAWL };
    const actions = [
      { ...envelope(), type: 'set-name', name: 'Ana' } as const,
      start,
      checkInInto(CRAWL, [start.id]),
      checkInInto(OTHER),
    ];
    await db.transaction(async (tx) => {
      for (const action of actions) await enqueue(tx, action);
    });
    expect(await db.all('SELECT id, type, crawl_id FROM outbox ORDER BY seq')).toEqual([
      { id: actions[0]!.id, type: 'set-name', crawl_id: null },
      { id: start.id, type: 'start-crawl', crawl_id: null },
      { id: actions[2]!.id, type: 'check-in', crawl_id: CRAWL },
      { id: actions[3]!.id, type: 'check-in', crawl_id: OTHER },
    ]);
  });

  it('the actions the app itself makes: only a check-in has a crawl', async () => {
    await setName(db, 'Ana');
    const crawlId = await startCrawl(db);
    await checkIn(db, { crawlId, place: { name: 'Pri Mari', position: null } });
    expect(await db.all('SELECT type, crawl_id FROM outbox ORDER BY seq')).toEqual([
      { type: 'set-name', crawl_id: null },
      { type: 'start-crawl', crawl_id: null },
      { type: 'check-in', crawl_id: crawlId },
    ]);
  });

  it('enqueue refuses a check-in the server would refuse, and writes nothing', async () => {
    const good = checkInInto(CRAWL);
    const bad = [
      { ...good, place: { ...good.place, lat: 46.05 } },
      { ...good, place: { ...good.place, accuracyM: 5 } },
      { ...good, place: { ...good.place, name: ' ' } },
      { ...good, crawlId: 'stag' },
      { ...good, table: 4 } as Action,
    ];
    for (const action of bad) {
      await expect(db.transaction((tx) => enqueue(tx, action))).rejects.toMatchObject({
        name: 'ZodError',
      });
    }
    expect(await db.all('SELECT * FROM outbox')).toEqual([]);
  });
});

describe('nextBatch', () => {
  it('gives waiting entries in the order they were made and skips refused ones', async () => {
    const first = await add('Ana');
    const second = await add('Bor');
    const third = await add('Cene');
    expect(second < first).toBe(true);
    expect(await ids()).toEqual([first, second, third]);
    await refuseEntry(db, second, 'name_length', 'A name is 1 to 40 characters');
    expect(await ids()).toEqual([first, third]);
  });

  it('holds the limit', async () => {
    const first = await add('Ana');
    const second = await add('Bor');
    await add('Cene');
    expect((await nextBatch(db, 2)).map((entry) => entry.id)).toEqual([first, second]);
  });
});

it('hasWaiting counts waiting entries only', async () => {
  expect(await hasWaiting(db)).toBe(false);
  const id = await add('Ana');
  expect(await hasWaiting(db)).toBe(true);
  await refuseEntry(db, id, 'name_length', 'A name is 1 to 40 characters');
  expect(await hasWaiting(db)).toBe(false);
});

describe('discard', () => {
  it('removes a waiting crawl and its rows', async () => {
    await discard(db, await addStart());
    expect(await readActionTables(db)).toEqual({ me: [], crawls: [], members: [], outbox: [] });
  });

  it('removes what depends on it first', async () => {
    const start = await addStart();
    const dependent = await add('Ana', [start]);
    const unrelated = await add('Bor');
    const nested = await add('Cene', [dependent]);
    const deleted: unknown[] = [];
    const watched: Database = {
      ...db,
      transaction: (work) =>
        db.transaction((tx) =>
          work({
            ...tx,
            run: (sql, params) => {
              if (sql.startsWith('DELETE FROM outbox')) deleted.push(params?.[0]);
              return tx.run(sql, params);
            },
          }),
        ),
    };
    await discard(watched, start);
    expect(deleted).toEqual([nested, dependent, start]);
    expect(await ids()).toEqual([unrelated]);
    expect((await readActionTables(db)).crawls).toEqual([]);
  });

  it('after first_sent_at is set throws CannotDiscardError and changes nothing', async () => {
    const start = await addStart();
    await markSent(start);
    const before = await readActionTables(db);
    await expect(discard(db, start)).rejects.toThrow(CannotDiscardError);
    expect(await readActionTables(db)).toEqual(before);
  });

  it('throws and changes nothing when something that depends on it was sent', async () => {
    const start = await addStart();
    const dependent = await add('Ana', [start]);
    await add('Bor', [dependent]);
    await markSent(dependent);
    const before = await readActionTables(db);
    await expect(discard(db, start)).rejects.toThrow(CannotDiscardError);
    expect(await readActionTables(db)).toEqual(before);
  });

  it('removes a refused entry, though it was sent', async () => {
    const start = await addStart();
    await markSent(start);
    await refuseEntry(db, start, 'already_in_crawl', 'You are already in a crawl');
    await discard(db, start);
    expect(await readActionTables(db)).toEqual({ me: [], crawls: [], members: [], outbox: [] });
  });

  it('removes a refused entry of a type the app does not know, and nothing else', async () => {
    await addStart();
    const before = await readActionTables(db);
    // As a newer version of the app would have written it.
    const id = newId();
    await db.run(
      `INSERT INTO outbox (id, type, action, depends_on, status, created_at)
       VALUES (?, 'dance', ?, '[]', 'waiting', ?)`,
      [id, JSON.stringify({ id, type: 'dance', happenedAt: nowIso() }), nowIso()],
    );
    await refuseEntry(db, id, 'invalid_action', 'This could not be read');
    await discard(db, id);
    expect(await readActionTables(db)).toEqual(before);
  });

  it('does nothing for an entry that does not exist', async () => {
    await setName(db, 'Ana');
    const before = await readActionTables(db);
    await discard(db, newId());
    expect(await readActionTables(db)).toEqual(before);
  });
});

it('useOutbox reruns when an entry is added, and gives refused entries too', async () => {
  const { result } = await renderDataHook(db, useOutbox);
  await waitFor(() => expect(result.current).toEqual([]));
  await act(() => setName(db, 'Ana'));
  await waitFor(() => expect(result.current).toHaveLength(1));
  await act(() => refuseEntry(db, result.current![0]!.id, 'name_length', 'Too long'));
  await act(() => setName(db, 'Bor'));
  await waitFor(() =>
    expect(result.current).toMatchObject([
      { status: 'refused', refusalCode: 'name_length', refusalReason: 'Too long' },
      { status: 'waiting', action: { name: 'Bor' } },
    ]),
  );
});
