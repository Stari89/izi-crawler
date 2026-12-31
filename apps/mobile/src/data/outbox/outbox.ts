import type { Action } from '@izi-crawler/shared';
import { useMemo } from 'react';

import type { Database, Queries } from '../db/types';
import { useQuery } from '../use-query';
import { ACTION_KINDS } from './action-kinds';
import type { EntryStatus } from './entries';

export { enqueue } from './entries';

export type OutboxEntry = {
  seq: number;
  id: string;
  type: string;
  action: Action;
  dependsOn: string[];
  status: EntryStatus;
  refusalCode: string | null;
  refusalReason: string | null;
  firstSentAt: string | null;
  createdAt: string;
};

type OutboxRow = {
  seq: number;
  id: string;
  type: string;
  action: string;
  depends_on: string;
  status: EntryStatus;
  refusal_code: string | null;
  refusal_reason: string | null;
  first_sent_at: string | null;
  created_at: string;
};

// The action was checked when it was added.
const toEntry = (row: OutboxRow): OutboxEntry => ({
  seq: row.seq,
  id: row.id,
  type: row.type,
  action: JSON.parse(row.action) as Action,
  dependsOn: JSON.parse(row.depends_on) as string[],
  status: row.status,
  refusalCode: row.refusal_code,
  refusalReason: row.refusal_reason,
  firstSentAt: row.first_sent_at,
  createdAt: row.created_at,
});

const ALL_ENTRIES = 'SELECT * FROM outbox ORDER BY seq';

export async function nextBatch(db: Queries, limit: number): Promise<OutboxEntry[]> {
  const rows = await db.all<OutboxRow>(
    "SELECT * FROM outbox WHERE status = 'waiting' ORDER BY seq LIMIT ?",
    [limit],
  );
  return rows.map(toEntry);
}

export async function hasWaiting(db: Queries): Promise<boolean> {
  return (await db.get("SELECT 1 FROM outbox WHERE status = 'waiting' LIMIT 1")) !== null;
}

// The entry, or one that depends on it, is already on its way to the server.
export class CannotDiscardError extends Error {
  constructor() {
    super('The action is already on its way and cannot be discarded');
    this.name = 'CannotDiscardError';
  }
}

export function discard(database: Database, actionId: string): Promise<void> {
  return database.transaction(async (tx) => {
    const entries = (await tx.all<OutboxRow>(ALL_ENTRIES)).map(toEntry);
    // One pass finds every depth: an action depends only on actions made before it.
    const ids = new Set([actionId]);
    const going = entries.filter((entry) => {
      const goes = entry.id === actionId || entry.dependsOn.some((id) => ids.has(id));
      if (goes) ids.add(entry.id);
      return goes;
    });
    if (going.some((entry) => entry.status === 'waiting' && entry.firstSentAt !== null)) {
      throw new CannotDiscardError();
    }
    for (const entry of going.reverse()) {
      await ACTION_KINDS[entry.action.type].discard(tx, entry.action);
      await tx.run('DELETE FROM outbox WHERE id = ?', [entry.id]);
    }
  });
}

export function useOutbox(): OutboxEntry[] | undefined {
  const { rows } = useQuery<OutboxRow>(ALL_ENTRIES, [], ['outbox']);
  return useMemo(() => rows?.map(toEntry), [rows]);
}
