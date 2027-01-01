import { type SetNameAction, setNameActionSchema } from '@izi-crawler/shared';
import { act, waitFor } from '@testing-library/react-native';

import { resetClock } from './clock';
import { migrate } from './db/migrate';
import { migrations } from './db/migrations';
import { createTestDatabase } from './db/testing/test-database';
import type { Database } from './db/types';
import type { Identity } from './identity/identity';
import { resetIdSource } from './ids';
import { isValidName, setName, useMe } from './me';
import { ACTION_KINDS } from './outbox/action-kinds';
import { discard, nextBatch } from './outbox/outbox';
import {
  createDeviceDatabase,
  pinClockAndIds,
  PINNED_TIME,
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

const readMe = () => db.get('SELECT name, server_name, name_action_id FROM me');
const nameActions = async () =>
  (await nextBatch(db, 50)).map((entry) => entry.action as SetNameAction);

async function setServerName(name: string) {
  await db.run('INSERT INTO me (id, name, server_name) VALUES (1, ?, ?)', [name, name]);
}

describe('setName', () => {
  it('writes the name and its outbox entry together', async () => {
    const changed = jest.fn();
    db.onChange(changed);
    await setName(db, 'Ana');

    const entries = await nextBatch(db, 50);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ type: 'set-name', status: 'waiting', dependsOn: [] });
    const action = setNameActionSchema.parse(entries[0]!.action);
    expect(action).toEqual({
      id: entries[0]!.id,
      type: 'set-name',
      happenedAt: PINNED_TIME,
      name: 'Ana',
    });
    expect(await readMe()).toEqual({ name: 'Ana', server_name: null, name_action_id: action.id });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalledWith(new Set(['me', 'crawl_members', 'outbox']));
  });

  it('keeps the name from the server when it changes the name', async () => {
    await setServerName('Ana');
    await setName(db, 'Bor');
    expect(await readMe()).toMatchObject({ name: 'Bor', server_name: 'Ana' });
  });

  it('that fails writes nothing', async () => {
    await setServerName('Ana');
    const before = await readMe();
    await db.run('DROP TABLE outbox');
    await expect(setName(db, 'Bor')).rejects.toThrow(/outbox/);
    expect(await readMe()).toEqual(before);
  });

  it('refuses 41 characters and trims', async () => {
    await expect(setName(db, 'a'.repeat(41))).rejects.toMatchObject({
      issues: [{ code: 'too_big' }],
    });
    expect(await readMe()).toBeNull();

    await setName(db, `  ${'a'.repeat(40)} `);
    expect(await readMe()).toMatchObject({ name: 'a'.repeat(40) });
    expect((await nameActions())[0]!.name).toBe('a'.repeat(40));
  });

  it('throws without an identity and makes none', async () => {
    await db.run('DELETE FROM identity');
    await expect(setName(db, 'Ana')).rejects.toThrow(/identity/);
    expect(await db.get('SELECT * FROM identity')).toBeNull();
    expect(await readMe()).toBeNull();
  });
});

describe('discarding a name', () => {
  it('puts the older one back when it is the newest of two waiting names', async () => {
    await setServerName('Server');
    await setName(db, 'Ana');
    await setName(db, 'Bor');
    const [older, newest] = await nameActions();

    await discard(db, newest!.id);
    expect(await readMe()).toMatchObject({ name: 'Ana', name_action_id: older!.id });

    await discard(db, older!.id);
    expect(await readMe()).toMatchObject({ name: 'Server', name_action_id: null });
  });

  it('puts server_name back when it is the only one', async () => {
    await setServerName('Server');
    await setName(db, 'Ana');
    await discard(db, (await nameActions())[0]!.id);
    expect(await readMe()).toMatchObject({ name: 'Server', name_action_id: null });
  });

  it('leaves the shown name when it is the older one', async () => {
    await setName(db, 'Ana');
    await setName(db, 'Bor');
    const [older, newest] = await nameActions();
    await discard(db, older!.id);
    expect(await readMe()).toMatchObject({ name: 'Bor', name_action_id: newest!.id });
  });
});

describe('the answer to a name', () => {
  const kind = ACTION_KINDS['set-name'];

  it('accepted: clears name_action_id only when it is this action', async () => {
    await setName(db, 'Ana');
    await setName(db, 'Bor');
    const [older, newest] = await nameActions();
    await db.transaction((tx) => kind.accepted(tx, older!));
    expect(await readMe()).toMatchObject({ name: 'Bor', name_action_id: newest!.id });
    await db.transaction((tx) => kind.accepted(tx, newest!));
    expect(await readMe()).toMatchObject({ name: 'Bor', name_action_id: null });
  });

  it('accepted: a newer name that is discarded goes back to the accepted one', async () => {
    await setServerName('Server');
    await setName(db, 'Ana');
    const [ana] = await nameActions();
    await db.run('DELETE FROM outbox WHERE id = ?', [ana!.id]);
    await db.transaction((tx) => kind.accepted(tx, ana!));
    await setName(db, 'Bor');
    await discard(db, (await nameActions())[0]!.id);
    expect(await readMe()).toEqual({ name: 'Ana', server_name: 'Ana', name_action_id: null });
  });

  it('refused: the name goes back, and the reason shows until it is discarded', async () => {
    await setServerName('Server');
    await setName(db, 'Ana');
    const [action] = await nameActions();
    await refuseEntry(db, action!.id, 'name_length', 'A name is 1 to 40 characters');
    await db.transaction((tx) => kind.refused(tx, action!));

    const { result } = await renderDataHook(db, useMe);
    await waitFor(() =>
      expect(result.current).toEqual({
        personId: identity.personId,
        registered: false,
        name: 'Server',
        sendState: 'refused',
        refusalReason: 'A name is 1 to 40 characters',
        nameActionId: action!.id,
      }),
    );
    await act(() => discard(db, action!.id));
    await waitFor(() =>
      expect(result.current).toMatchObject({
        name: 'Server',
        sendState: 'sent',
        refusalReason: null,
      }),
    );
  });

  it('refused: leaves a newer name', async () => {
    await setName(db, 'Ana');
    await setName(db, 'Bor');
    const [older, newest] = await nameActions();
    await refuseEntry(db, older!.id, 'name_length', 'A name is 1 to 40 characters');
    await db.transaction((tx) => kind.refused(tx, older!));
    expect(await readMe()).toMatchObject({ name: 'Bor', name_action_id: newest!.id });
  });
});

describe('isValidName', () => {
  it('takes 1 to 40 characters once trimmed', () => {
    expect(isValidName('A')).toBe(true);
    expect(isValidName(`  ${'a'.repeat(40)}  `)).toBe(true);
    expect(isValidName('')).toBe(false);
    expect(isValidName('   ')).toBe(false);
    expect(isValidName('a'.repeat(41))).toBe(false);
  });
});

describe('useMe', () => {
  it('gives no name before one is set, then the name as waiting', async () => {
    const { result } = await renderDataHook(db, useMe);
    const me = { personId: identity.personId, registered: false, refusalReason: null };
    await waitFor(() =>
      expect(result.current).toEqual({ ...me, name: null, sendState: 'sent', nameActionId: null }),
    );
    await act(() => setName(db, 'Ana'));
    const [action] = await db.all<{ id: string }>('SELECT id FROM outbox');
    await waitFor(() =>
      expect(result.current).toEqual({
        ...me,
        name: 'Ana',
        sendState: 'waiting',
        nameActionId: action!.id,
      }),
    );
  });

  it('says when the server knows the device', async () => {
    const { result } = await renderDataHook(db, useMe);
    await waitFor(() => expect(result.current).toMatchObject({ registered: false }));
    await act(() => db.run("UPDATE identity SET registered_at = '2026-12-31T18:00:00.000Z'"));
    await waitFor(() => expect(result.current).toMatchObject({ registered: true }));
  });

  it('throws a query that fails, for the error boundary', async () => {
    await db.run('DROP TABLE me');
    const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(
      renderDataHook(db, useMe).then(async (hook) => {
        await waitFor(() => expect(hook.result.current).toBeDefined());
      }),
    ).rejects.toThrow(/no such table/);
    errors.mockRestore();
  });

  it('is still waiting when the entry is gone and the record is not back', async () => {
    await setName(db, 'Ana');
    await db.run('DELETE FROM outbox');
    const { result } = await renderDataHook(db, useMe);
    await waitFor(() => expect(result.current).toMatchObject({ sendState: 'waiting' }));
  });

  it('is null with no identity', async () => {
    const empty = createTestDatabase();
    await migrate(empty, migrations);
    const { result, unmount } = await renderDataHook(empty, useMe);
    await waitFor(() => expect(result.current).toBeNull());
    await unmount();
    await empty.close();
  });
});

describe('my name in my member rows', () => {
  const memberNames = async () =>
    (await db.all<{ name: string | null }>('SELECT name FROM crawl_members ORDER BY rowid')).map(
      (row) => row.name,
    );

  // In a crawl that is on, unless it is given an end.
  async function addMember(
    crawlId: string,
    personId: string,
    name: string,
    endedAt: string | null = null,
  ) {
    await db.run('INSERT OR IGNORE INTO crawls (id, started_at, ended_at) VALUES (?, ?, ?)', [
      crawlId,
      PINNED_TIME,
      endedAt,
    ]);
    await db.run(
      `INSERT INTO crawl_members (crawl_id, person_id, name, is_admin, joined_at)
       VALUES (?, ?, ?, 0, ?)`,
      [crawlId, personId, name, PINNED_TIME],
    );
  }

  it('an ended crawl keeps the name it ended with: a new name, a discard and a refusal leave it', async () => {
    await setServerName('Ana');
    await addMember('ended', identity.personId, 'Ana', PINNED_TIME);
    await addMember('on', identity.personId, 'Ana');
    await setName(db, 'Bo');
    expect(await memberNames()).toEqual(['Ana', 'Bo']);

    await db.run("UPDATE crawl_members SET name = 'Then' WHERE crawl_id = 'ended'");
    const [action] = await nameActions();
    await discard(db, action!.id);
    expect(await memberNames()).toEqual(['Then', 'Ana']);

    await setName(db, 'Cy');
    const [next] = await nameActions();
    await refuseEntry(db, next!.id, 'name_length', 'A name is 1 to 40 characters');
    await db.transaction((tx) => ACTION_KINDS['set-name'].refused(tx, next!));
    expect(await memberNames()).toEqual(['Then', 'Ana']);
  });

  it('a crawl the person left keeps the name they had then, though it is still on', async () => {
    await setServerName('Ana');
    await addMember('left', identity.personId, 'Ana');
    await db.run("UPDATE crawls SET left_at = ? WHERE id = 'left'", [PINNED_TIME]);
    await addMember('on', identity.personId, 'Ana');
    await setName(db, 'Bo');
    expect(await memberNames()).toEqual(['Ana', 'Bo']);
  });

  it('a new name shows on my rows at once, in every crawl that is on, and on nobody else', async () => {
    await setServerName('Ana');
    await addMember('crawl-1', identity.personId, 'Ana');
    await addMember('crawl-1', 'someone-else', 'Luka');
    await addMember('crawl-2', identity.personId, 'Ana');
    const changed = jest.fn();
    db.onChange(changed);

    await setName(db, 'Bo');
    expect(await memberNames()).toEqual(['Bo', 'Luka', 'Bo']);
    expect(changed.mock.calls.flatMap(([tables]) => [...tables])).toContain('crawl_members');
  });

  it('a discarded name puts the one before it back', async () => {
    await setServerName('Ana');
    await addMember('crawl-1', identity.personId, 'Ana');
    await setName(db, 'Bo');
    await setName(db, 'Cy');
    const [older, newest] = await nameActions();
    await discard(db, newest!.id);
    expect(await memberNames()).toEqual(['Bo']);
    await discard(db, older!.id);
    expect(await memberNames()).toEqual(['Ana']);
  });

  it('a refused name puts the one before it back', async () => {
    await setServerName('Ana');
    await addMember('crawl-1', identity.personId, 'Ana');
    await setName(db, 'Bo');
    const [action] = await nameActions();
    await refuseEntry(db, action!.id, 'name_length', 'A name is 1 to 40 characters');
    await db.transaction((tx) => ACTION_KINDS['set-name'].refused(tx, action!));
    expect(await memberNames()).toEqual(['Ana']);
  });
});
