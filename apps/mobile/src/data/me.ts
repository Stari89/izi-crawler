import { nameSchema } from '@izi-crawler/shared';
import { useMemo } from 'react';

import { nowIso } from './clock';
import type { Database, Queries } from './db/types';
import { readIdentity } from './identity/identity';
import { newId } from './ids';
import { keepSiteData } from './keep-site-data';
import type { ActionKind } from './outbox/action-kinds';
import { enqueue, type EntryStatus, type SendState, sendStateOf } from './outbox/entries';
import { useRows } from './use-query';

export type Me = {
  personId: string;
  // The server knows this device. False until the first sync, and again after "Delete my data".
  registered: boolean;
  name: string | null;
  sendState: SendState;
  refusalReason: string | null;
  // The outbox entry of the name while it waits or is refused: what `discard` takes.
  nameActionId: string | null;
};

type MeRow = {
  person_id: string;
  registered_at: string | null;
  name: string | null;
  name_action_id: string | null;
  status: EntryStatus | null;
  refusal_reason: string | null;
};

// Null when the device has no identity yet.
export function useMe(): Me | null | undefined {
  const rows = useRows<MeRow>(
    `SELECT i.person_id, i.registered_at, me.name, me.name_action_id, o.status, o.refusal_reason
     FROM identity i
     LEFT JOIN me ON me.id = 1
     LEFT JOIN outbox o ON o.id = me.name_action_id`,
    [],
    ['identity', 'me', 'outbox'],
  );
  return useMemo(() => {
    if (!rows) return undefined;
    const row = rows[0];
    if (!row) return null;
    return {
      personId: row.person_id,
      registered: row.registered_at !== null,
      name: row.name,
      sendState: sendStateOf(row.name_action_id, row.status),
      refusalReason: row.refusal_reason,
      nameActionId: row.name_action_id,
    };
  }, [rows]);
}

type MeValues = { name?: string | null; server_name?: string | null; name_action_id?: string };

// Writes only the columns it is given. The first write makes the row.
async function writeMe(tx: Queries, values: MeValues): Promise<void> {
  const columns = Object.keys(values);
  await tx.run(
    `INSERT INTO me (id, ${columns.join(', ')}) VALUES (1${', ?'.repeat(columns.length)})
     ON CONFLICT (id) DO UPDATE SET ${columns.map((c) => `${c} = excluded.${c}`).join(', ')}`,
    Object.values(values),
  );
}

// A name is in the outbox, not sent yet or not answered yet.
export async function isNameWaiting(tx: Queries): Promise<boolean> {
  const row = await tx.get(
    "SELECT 1 FROM outbox WHERE type = 'set-name' AND status = 'waiting' LIMIT 1",
  );
  return row !== null;
}

// The name in the server's record. A name still waiting to be sent stays the one that shows.
export async function writeServerName(tx: Queries, name: string | null): Promise<void> {
  await writeMe(
    tx,
    (await isNameWaiting(tx)) ? { server_name: name } : { name, server_name: name },
  );
}

// My member rows carry the name the device shows for me, in every crawl that is on. So Crew and
// the chat's lines follow a name before it is sent. An ended crawl keeps the names it ended with,
// as on the server, which writes a new name only into crawls that are on; a crawl the person
// left stays as it was when they left.
// The server's member record replaces the row when it comes.
async function showNameOnMyMemberRows(tx: Queries): Promise<void> {
  await tx.run(
    `UPDATE crawl_members SET name = (SELECT name FROM me WHERE id = 1)
     WHERE person_id = (SELECT person_id FROM identity WHERE id = 1)
       AND crawl_id IN (SELECT id FROM crawls WHERE ended_at IS NULL AND left_at IS NULL)
       AND EXISTS (SELECT 1 FROM me WHERE id = 1)`,
  );
}

// For the pull, after it wrote a member record: the record has the name the server holds, and a
// name still waiting to be sent stays the one that shows.
export async function keepWaitingNameOnMyMemberRows(tx: Queries): Promise<void> {
  if (await isNameWaiting(tx)) await showNameOnMyMemberRows(tx);
}

async function enqueueName(tx: Queries, name: string): Promise<void> {
  const id = newId();
  await writeMe(tx, { name, name_action_id: id });
  await showNameOnMyMemberRows(tx);
  await enqueue(tx, { id, type: 'set-name', happenedAt: nowIso(), name });
}

// For a server that lost the name. A name still waiting to be sent is enough.
export async function sendNameAgain(tx: Queries): Promise<void> {
  const me = await tx.get<{ name: string | null }>('SELECT name FROM me WHERE id = 1');
  if (me && me.name !== null && !(await isNameWaiting(tx))) await enqueueName(tx, me.name);
}

// Whether setName takes it: 1 to 40 characters once the spaces round it are gone.
export function isValidName(name: string): boolean {
  return nameSchema.safeParse(name).success;
}

// Throws nameSchema's ZodError on a bad name.
export async function setName(database: Database, name: string): Promise<void> {
  const trimmed = nameSchema.parse(name);
  // From here on there is something to lose, so the browser is asked to keep the site's data.
  // First thing, before anything is awaited: a browser that asks the person needs the press.
  // Every time, not only the first: a browser that said no may say yes later.
  void keepSiteData();
  await database.transaction(async (tx) => {
    if (!(await readIdentity(tx))) throw new Error('Setting a name needs an identity');
    await enqueueName(tx, trimmed);
  });
}

// The newest waiting name made before this action, if there is one.
async function waitingNameBefore(tx: Queries, actionId: string) {
  const row = await tx.get<{ id: string; action: string }>(
    `SELECT id, action FROM outbox
     WHERE type = 'set-name' AND status = 'waiting'
       AND seq < (SELECT seq FROM outbox WHERE id = ?)
     ORDER BY seq DESC LIMIT 1`,
    [actionId],
  );
  return row && { id: row.id, name: (JSON.parse(row.action) as { name: string }).name };
}

export const setNameKind: ActionKind = {
  type: 'set-name',
  async discard(tx, action) {
    const older = await waitingNameBefore(tx, action.id);
    await tx.run(
      'UPDATE me SET name = COALESCE(?, server_name), name_action_id = ? WHERE name_action_id = ?',
      [older?.name ?? null, older?.id ?? null, action.id],
    );
    await showNameOnMyMemberRows(tx);
  },
  // The name is the server's from now on, before its record comes back: a later name that is
  // refused or discarded falls back to it.
  async accepted(tx, action) {
    if (action.type !== 'set-name') return;
    await tx.run('UPDATE me SET server_name = ?', [action.name]);
    await tx.run('UPDATE me SET name_action_id = NULL WHERE name_action_id = ?', [action.id]);
  },
  // name_action_id stays, so the refusal and its reason show until the entry is discarded.
  async refused(tx, action) {
    const older = await waitingNameBefore(tx, action.id);
    await tx.run('UPDATE me SET name = COALESCE(?, server_name) WHERE name_action_id = ?', [
      older?.name ?? null,
      action.id,
    ]);
    await showNameOnMyMemberRows(tx);
  },
};
