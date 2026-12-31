import { nameSchema } from '@izi-crawler/shared';
import { useMemo } from 'react';

import { nowIso } from './clock';
import type { Database, Queries } from './db/types';
import { readIdentity } from './identity/identity';
import { newId } from './ids';
import type { ActionKind } from './outbox/action-kinds';
import { enqueue, type EntryStatus, type SendState, sendStateOf } from './outbox/entries';
import { useQuery } from './use-query';

export type Me = {
  personId: string;
  name: string | null;
  sendState: SendState;
  refusalReason: string | null;
};

type MeRow = {
  person_id: string;
  name: string | null;
  name_action_id: string | null;
  status: EntryStatus | null;
  refusal_reason: string | null;
};

// Null when the device has no identity yet.
export function useMe(): Me | null | undefined {
  const { rows } = useQuery<MeRow>(
    `SELECT i.person_id, me.name, me.name_action_id, o.status, o.refusal_reason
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
      name: row.name,
      sendState: sendStateOf(row.name_action_id, row.status),
      refusalReason: row.refusal_reason,
    };
  }, [rows]);
}

// Throws nameSchema's ZodError on a bad name.
export async function setName(database: Database, name: string): Promise<void> {
  const trimmed = nameSchema.parse(name);
  await database.transaction(async (tx) => {
    if (!(await readIdentity(tx))) throw new Error('Setting a name needs an identity');
    const id = newId();
    await tx.run(
      `INSERT INTO me (id, name, name_action_id) VALUES (1, ?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, name_action_id = excluded.name_action_id`,
      [trimmed, id],
    );
    await enqueue(tx, { id, type: 'set-name', happenedAt: nowIso(), name: trimmed });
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
  },
};
