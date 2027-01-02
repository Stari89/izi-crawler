import { type Action, actionSchema } from '@izi-crawler/shared';

import { nowIso } from '../clock';
import type { Queries } from '../db/types';

// Apart from outbox.ts, which needs the action kinds, and they need this: one file would be a cycle.

export type EntryStatus = 'waiting' | 'refused';
export type SendState = 'sent' | 'waiting' | 'refused';

// The crawl an action belongs to: its entry goes from the outbox when that crawl goes from the
// device (the person was removed from it). Null for an action that belongs to no crawl: a name
// is the person's, and a crawl's start is the crawl itself, which the server has never heard of
// while its start waits, so no feed can take it away.
// A new action type does not compile until it is named here.
export function crawlOf(action: Action): string | null {
  switch (action.type) {
    case 'check-in':
      return action.crawlId;
    case 'set-name':
    case 'start-crawl':
      return null;
  }
}

// Inside the caller's transaction, next to the action's own writes.
export async function enqueue(tx: Queries, action: Action): Promise<void> {
  const parsed = actionSchema.parse(action);
  const { dependsOn = [], ...rest } = parsed;
  const sent = dependsOn.length > 0 ? { ...rest, dependsOn } : rest;
  await tx.run(
    `INSERT INTO outbox (id, type, action, depends_on, status, created_at, crawl_id)
     VALUES (?, ?, ?, ?, 'waiting', ?, ?)`,
    [
      rest.id,
      rest.type,
      JSON.stringify(sent),
      JSON.stringify(dependsOn),
      nowIso(),
      crawlOf(parsed),
    ],
  );
}

// `status` is that of the outbox entry named by `pendingActionId`, null when there is no such entry:
// the server accepted it, and the record it made has not come back yet.
export function sendStateOf(pendingActionId: string | null, status: EntryStatus | null): SendState {
  if (pendingActionId === null) return 'sent';
  return status === 'refused' ? 'refused' : 'waiting';
}
