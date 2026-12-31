import { type Action, actionSchema } from '@izi-crawler/shared';

import { nowIso } from '../clock';
import type { Queries } from '../db/types';

// Apart from outbox.ts, which needs the action kinds, and they need this: one file would be a cycle.

export type EntryStatus = 'waiting' | 'refused';
export type SendState = 'sent' | 'waiting' | 'refused';

// Inside the caller's transaction, next to the action's own writes.
export async function enqueue(tx: Queries, action: Action): Promise<void> {
  const { dependsOn = [], ...rest } = actionSchema.parse(action);
  const sent = dependsOn.length > 0 ? { ...rest, dependsOn } : rest;
  await tx.run(
    `INSERT INTO outbox (id, type, action, depends_on, status, created_at)
     VALUES (?, ?, ?, ?, 'waiting', ?)`,
    [rest.id, rest.type, JSON.stringify(sent), JSON.stringify(dependsOn), nowIso()],
  );
}

// `status` is that of the outbox entry named by `pendingActionId`, null when there is no such entry:
// the server accepted it, and the record it made has not come back yet.
export function sendStateOf(pendingActionId: string | null, status: EntryStatus | null): SendState {
  if (pendingActionId === null) return 'sent';
  return status === 'refused' ? 'refused' : 'waiting';
}
