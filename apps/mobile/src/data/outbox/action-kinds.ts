import type { Action } from '@izi-crawler/shared';

import { checkInKind } from '../check-ins';
import { startCrawlKind } from '../crawls';
import type { Queries } from '../db/types';
import { setNameKind } from '../me';

// What the device does to its own data for an action. Each runs while the action's outbox entry
// still has its row, except `accepted`, whose entry may be gone.
export type ActionKind = {
  type: Action['type'];
  discard(tx: Queries, action: Action): Promise<void>; // remove the local effect
  accepted(tx: Queries, action: Action): Promise<void>;
  refused(tx: Queries, action: Action): Promise<void>;
};

export const ACTION_KINDS: Readonly<Record<Action['type'], ActionKind>> = {
  'set-name': setNameKind,
  'start-crawl': startCrawlKind,
  'check-in': checkInKind,
};

// Undefined for a type this version of the app does not know: a newer version wrote the entry.
export const kindOf = (entry: { type: string }): ActionKind | undefined =>
  (ACTION_KINDS as Partial<Record<string, ActionKind>>)[entry.type];
