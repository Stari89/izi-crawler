import { startCrawlActionSchema } from '@izi-crawler/shared';
import { act, waitFor } from '@testing-library/react-native';

import { resetClock, setClock } from './clock';
import {
  activeCrawl,
  AlreadyInCrawlError,
  type Crawl,
  crawlTitle,
  isIn,
  isOver,
  startCrawl,
  useCrawl,
  useCrawls,
} from './crawls';
import type { Database } from './db/types';
import type { Identity } from './identity/identity';
import { newId, resetIdSource } from './ids';
import { setName } from './me';
import { ACTION_KINDS } from './outbox/action-kinds';
import { nextBatch } from './outbox/outbox';
import {
  createDeviceDatabase,
  pinClockAndIds,
  PINNED_TIME,
  readActionTables,
  refuseEntry,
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

const REASON = 'You are already in a crawl';

async function refuseTheStart() {
  const [entry] = await nextBatch(db, 1);
  await refuseEntry(db, entry!.id, 'already_in_crawl', REASON);
}

describe('startCrawl', () => {
  it('writes the crawl, my member row and the outbox entry together', async () => {
    await setName(db, 'Ana');
    const changed = jest.fn();
    db.onChange(changed);
    const crawlId = await startCrawl(db);

    const entry = (await nextBatch(db, 50))[1]!;
    expect(startCrawlActionSchema.parse(entry.action)).toEqual({
      id: entry.id,
      type: 'start-crawl',
      happenedAt: PINNED_TIME,
      crawlId,
    });
    const tables = await readActionTables(db);
    expect(tables.crawls).toEqual([
      {
        id: crawlId,
        name: null,
        started_at: PINNED_TIME,
        ended_at: null,
        left_at: null,
        pending_action_id: entry.id,
      },
    ]);
    expect(tables.members).toEqual([
      {
        crawl_id: crawlId,
        person_id: identity.personId,
        name: 'Ana',
        is_admin: 1,
        joined_at: PINNED_TIME,
        pending_action_id: entry.id,
      },
    ]);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalledWith(new Set(['crawls', 'crawl_members', 'outbox']));
  });

  it('works before a name is set', async () => {
    await startCrawl(db);
    expect((await readActionTables(db)).members).toMatchObject([{ name: null }]);
  });

  it('that fails writes nothing', async () => {
    // Enough of a table for the check before the writes, and too little for the entry.
    await db.run('DROP TABLE outbox');
    await db.run('CREATE TABLE outbox (id TEXT, status TEXT)');
    await expect(startCrawl(db)).rejects.toThrow(/outbox/);
    expect(await db.all('SELECT * FROM crawls')).toEqual([]);
    expect(await db.all('SELECT * FROM crawl_members')).toEqual([]);
  });

  it('throws without an identity', async () => {
    await db.run('DELETE FROM identity');
    await expect(startCrawl(db)).rejects.toThrow(/identity/);
  });

  it('while in a crawl throws AlreadyInCrawlError and writes nothing', async () => {
    await startCrawl(db);
    const before = await readActionTables(db);
    await expect(startCrawl(db)).rejects.toThrow(AlreadyInCrawlError);
    expect(await readActionTables(db)).toEqual(before);

    // Accepted, and its record not back yet: still in it.
    await db.run('DELETE FROM outbox');
    await expect(startCrawl(db)).rejects.toThrow(AlreadyInCrawlError);
  });

  it('is not blocked by an ended crawl', async () => {
    const first = await startCrawl(db);
    await db.run('UPDATE crawls SET ended_at = ? WHERE id = ?', [PINNED_TIME, first]);
    await expect(startCrawl(db)).resolves.not.toBe(first);
  });

  it('is not blocked by a crawl the person left, which is still on', async () => {
    const first = await startCrawl(db);
    await db.run('UPDATE crawls SET left_at = ?, pending_action_id = NULL WHERE id = ?', [
      PINNED_TIME,
      first,
    ]);
    await expect(startCrawl(db)).resolves.not.toBe(first);
  });

  it('is not blocked by a refused crawl', async () => {
    const first = await startCrawl(db);
    await refuseTheStart();
    await expect(startCrawl(db)).resolves.not.toBe(first);
  });
});

it('the answer to a start leaves the rows', async () => {
  await startCrawl(db);
  const before = await readActionTables(db);
  const [entry] = await nextBatch(db, 1);
  await db.transaction(async (tx) => {
    await ACTION_KINDS['start-crawl'].accepted(tx, entry!.action);
    await ACTION_KINDS['start-crawl'].refused(tx, entry!.action);
  });
  expect(await readActionTables(db)).toEqual(before);
});

describe('useCrawls', () => {
  it('shows a started crawl as waiting, then as refused, then as sent', async () => {
    const { result } = await renderDataHook(db, useCrawls);
    await waitFor(() => expect(result.current).toEqual([]));

    let id = '';
    await act(async () => {
      id = await startCrawl(db);
    });
    const crawl = { id, name: null, startedAt: PINNED_TIME, endedAt: null, leftAt: null };
    const [entry] = await nextBatch(db, 1);
    const startActionId = entry!.id;
    await waitFor(() =>
      expect(result.current).toEqual([
        {
          ...crawl,
          sendState: 'waiting',
          refusalReason: null,
          startActionId,
          startOnItsWay: false,
        },
      ]),
    );

    await act(refuseTheStart);
    await waitFor(() =>
      expect(result.current).toEqual([
        {
          ...crawl,
          sendState: 'refused',
          refusalReason: REASON,
          startActionId,
          startOnItsWay: false,
        },
      ]),
    );

    await act(() => db.run('UPDATE crawls SET pending_action_id = NULL'));
    await waitFor(() =>
      expect(result.current).toEqual([
        {
          ...crawl,
          sendState: 'sent',
          refusalReason: null,
          startActionId: null,
          startOnItsWay: false,
        },
      ]),
    );
  });

  it('has no start to discard once the server took it, before its record is back', async () => {
    await startCrawl(db);
    await db.run('DELETE FROM outbox');
    const { result } = await renderDataHook(db, useCrawls);
    await waitFor(() =>
      expect(result.current).toMatchObject([{ sendState: 'waiting', startActionId: null }]),
    );
  });

  it('says a waiting start is on its way once a push went out with it', async () => {
    await startCrawl(db);
    const { result } = await renderDataHook(db, useCrawls);
    await waitFor(() => expect(result.current).toMatchObject([{ startOnItsWay: false }]));
    await act(() =>
      db.run("UPDATE outbox SET first_sent_at = ? WHERE type = 'start-crawl'", [PINNED_TIME]),
    );
    await waitFor(() => expect(result.current).toMatchObject([{ startOnItsWay: true }]));
    // A refused start can be discarded, sent or not.
    await act(() => db.run("UPDATE outbox SET status = 'refused' WHERE type = 'start-crawl'"));
    await waitFor(() =>
      expect(result.current).toMatchObject([{ sendState: 'refused', startOnItsWay: false }]),
    );
  });

  it('gives the newest start first', async () => {
    const first = await startCrawl(db);
    await db.run('UPDATE crawls SET ended_at = ?', [PINNED_TIME]);
    setClock(() => new Date('2026-12-31T19:00:00.000Z'));
    const second = await startCrawl(db);
    const { result } = await renderDataHook(db, useCrawls);
    await waitFor(() => expect(result.current?.map((c) => c.id)).toEqual([second, first]));
  });
});

describe('useCrawl', () => {
  it('gives the crawl with one admin member with my name', async () => {
    await setName(db, 'Ana');
    const id = await startCrawl(db);
    const startActionId = (await nextBatch(db, 50)).find((e) => e.type === 'start-crawl')!.id;
    const { result } = await renderDataHook(db, () => useCrawl(id));
    await waitFor(() =>
      expect(result.current).toEqual({
        crawl: {
          id,
          name: null,
          startedAt: PINNED_TIME,
          endedAt: null,
          leftAt: null,
          sendState: 'waiting',
          refusalReason: null,
          startActionId,
          startOnItsWay: false,
        },
        members: [
          {
            crawlId: id,
            personId: identity.personId,
            name: 'Ana',
            isAdmin: true,
            joinedAt: PINNED_TIME,
          },
        ],
        // The server has not told of it yet.
        details: null,
      }),
    );
  });

  const addDetails = (id: string, code: string | null, letsIn: string, startedBy: string | null) =>
    db.run(
      'INSERT INTO crawl_details (crawl_id, invite_code, lets_in, started_by_name) VALUES (?, ?, ?, ?)',
      [id, code, letsIn, startedBy],
    );

  it('gives the details, and follows them', async () => {
    const id = await startCrawl(db);
    await addDetails(id, 'K7P2QX', 'admins', 'Ana');
    const { result } = await renderDataHook(db, () => useCrawl(id));
    await waitFor(() =>
      expect(result.current?.details).toEqual({
        inviteCode: 'K7P2QX',
        letsIn: 'admins',
        startedByName: 'Ana',
      }),
    );
    await act(async () => {
      await db.run(
        "UPDATE crawl_details SET lets_in = 'members', started_by_name = NULL WHERE crawl_id = ?",
        [id],
      );
    });
    await waitFor(() =>
      expect(result.current?.details).toEqual({
        inviteCode: 'K7P2QX',
        letsIn: 'members',
        startedByName: null,
      }),
    );
    // One row per member still, with the details beside each.
    expect(result.current?.members).toHaveLength(1);
  });

  it('never gives a code for an ended crawl, whatever its row says', async () => {
    const id = await startCrawl(db);
    await addDetails(id, 'K7P2QX', 'admins', 'Ana');
    const { result } = await renderDataHook(db, () => useCrawl(id));
    await waitFor(() => expect(result.current?.details?.inviteCode).toBe('K7P2QX'));
    await act(async () => {
      await db.run('UPDATE crawls SET ended_at = ? WHERE id = ?', [PINNED_TIME, id]);
    });
    await waitFor(() => expect(result.current?.crawl.endedAt).toBe(PINNED_TIME));
    expect(result.current?.details).toEqual({
      inviteCode: null,
      letsIn: 'admins',
      startedByName: 'Ana',
    });
  });

  it('never gives a code for a crawl the person left, though the row still has it', async () => {
    const id = await startCrawl(db);
    await addDetails(id, 'K7P2QX', 'admins', 'Ana');
    await db.run('UPDATE crawls SET left_at = ? WHERE id = ?', [PINNED_TIME, id]);
    const { result } = await renderDataHook(db, () => useCrawl(id));
    await waitFor(() => expect(result.current?.crawl.leftAt).toBe(PINNED_TIME));
    expect(result.current?.crawl.endedAt).toBeNull();
    expect(result.current?.details).toEqual({
      inviteCode: null,
      letsIn: 'admins',
      startedByName: 'Ana',
    });
  });

  it('reads a value of who lets people in that it does not know as the stricter one', async () => {
    const id = await startCrawl(db);
    await addDetails(id, 'K7P2QX', 'everyone', null);
    const { result } = await renderDataHook(db, () => useCrawl(id));
    await waitFor(() => expect(result.current?.details?.letsIn).toBe('admins'));
  });

  it("does not give another crawl's details", async () => {
    const id = await startCrawl(db);
    await addDetails(newId(), 'K7P2QX', 'members', 'Bor');
    const { result } = await renderDataHook(db, () => useCrawl(id));
    await waitFor(() => expect(result.current).toMatchObject({ crawl: { id }, details: null }));
  });

  it('gives a crawl whose members are not here yet', async () => {
    const id = newId();
    await db.run('INSERT INTO crawls (id, started_at) VALUES (?, ?)', [id, PINNED_TIME]);
    const { result } = await renderDataHook(db, () => useCrawl(id));
    await waitFor(() => expect(result.current).toMatchObject({ crawl: { id }, members: [] }));
  });

  it('is null for a crawl that is not here', async () => {
    const id = newId();
    const { result } = await renderDataHook(db, () => useCrawl(id));
    await waitFor(() => expect(result.current).toBeNull());
  });
});

const crawlAt = (startedAt: string, rest: Partial<Crawl> = {}): Crawl => ({
  id: newId(),
  name: null,
  startedAt,
  endedAt: null,
  leftAt: null,
  sendState: 'sent',
  refusalReason: null,
  startActionId: null,
  startOnItsWay: false,
  ...rest,
});

describe('crawlTitle', () => {
  it('is the stored name when there is one', () => {
    expect(crawlTitle({ name: 'Birthday', startedAt: PINNED_TIME })).toBe('Birthday');
  });

  it("is made from the start, on the device's clock, when there is none", () => {
    // Noon on the device's own clock, whatever its time zone: a Friday.
    const noon = new Date(2026, 11, 18, 12, 0).toISOString();
    expect(crawlTitle({ name: null, startedAt: noon })).toBe('Friday afternoon');
    const afterMidnight = new Date(2026, 11, 19, 1, 30).toISOString();
    expect(crawlTitle({ name: null, startedAt: afterMidnight })).toBe('Friday night');
  });
});

describe('crawlTitle in a time zone', () => {
  afterEach(() => jest.restoreAllMocks());

  // getTimezoneOffset counts minutes west of UTC: -120 is two hours east.
  it.each([
    [-120, 'Friday night'],
    [300, 'Friday afternoon'],
    [-600, 'Saturday morning'],
    [0, 'Friday night'],
  ])('uses the offset of the device (%i)', (offset, title) => {
    jest.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(offset);
    expect(crawlTitle({ name: null, startedAt: '2026-12-18T19:10:00.000Z' })).toBe(title);
  });
});

describe('activeCrawl', () => {
  it('is the crawl that has not ended and was not refused', () => {
    const ended = crawlAt('2026-12-31T20:00:00.000Z', { endedAt: '2026-12-31T21:00:00.000Z' });
    const refused = crawlAt('2026-12-31T19:00:00.000Z', { sendState: 'refused' });
    const waiting = crawlAt('2026-12-31T18:00:00.000Z', { sendState: 'waiting' });
    expect(activeCrawl([ended, refused, waiting])).toBe(waiting);
    expect(activeCrawl([ended, refused])).toBeNull();
    expect(activeCrawl([])).toBeNull();
  });

  it('is not a crawl the person left, though it is still on', () => {
    const left = crawlAt('2026-12-31T20:00:00.000Z', { leftAt: '2026-12-31T21:00:00.000Z' });
    const on = crawlAt('2026-12-31T22:00:00.000Z');
    expect(activeCrawl([left])).toBeNull();
    expect(activeCrawl([left, on])).toBe(on);
  });
});

describe('isOver and isIn', () => {
  it('a crawl is over for the person once it ended or they left it', () => {
    const on = crawlAt(PINNED_TIME);
    const ended = crawlAt(PINNED_TIME, { endedAt: PINNED_TIME });
    const left = crawlAt(PINNED_TIME, { leftAt: PINNED_TIME });
    const refused = crawlAt(PINNED_TIME, { sendState: 'refused' });
    expect([on, ended, left, refused].map(isOver)).toEqual([false, true, true, false]);
    expect([on, ended, left, refused].map(isIn)).toEqual([true, false, false, false]);
  });
});
