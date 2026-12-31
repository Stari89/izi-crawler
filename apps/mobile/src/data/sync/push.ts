import {
  PUSH_MAX_ACTIONS,
  type ReceivedActionResult,
  type ReceivedPushResponse,
  REFUSALS,
  type RefusalCode,
} from '@izi-crawler/shared';

import { nowIso } from '../clock';
import type { Database, Queries } from '../db/types';
import { kindOf } from '../outbox/action-kinds';
import { hasWaiting, nextBatch, type OutboxEntry } from '../outbox/outbox';
import { ApiResponseError, type SyncApi } from './api';
import type { Session } from './session';

type Deps = { database: Database; api: SyncApi; session: Session };
// The code is the server's own, also when this version of the app does not know it.
type Refusal = { code: string; reason?: string };

// For a refusal that comes with no reason.
const NO_REASON = 'The server did not accept this';

const refusal = (code: RefusalCode): Refusal => ({ code, reason: REFUSALS[code] });

// Sends every waiting entry, a batch at a time, until none is left. Returns how many the server
// answered; those refused on the device because of what they depend on are not counted.
// Rejects on the first error, with everything unanswered still waiting. Sending it again is safe:
// the server repeats the answers it has stored.
// Nothing here guards against two calls at the same time: the caller runs one at a time.
export async function pushOutbox(deps: Deps): Promise<number> {
  let answered = 0;
  for (;;) {
    if (!(await hasWaiting(deps.database))) return answered;
    // A token before the stamp: without one nothing can leave the device. A held one costs no request.
    await deps.session.withToken(async () => undefined);
    const batch = await takeBatch(deps.database);
    if (batch.length === 0) return answered;
    const results = await send(deps, batch);
    if (results) {
      await applyAnswers(deps.database, batch, results);
      answered += batch.length;
    } else {
      answered += await sendOneByOne(deps, batch);
    }
  }
}

// Commits first_sent_at before anything is sent: from then on an entry cannot be discarded.
function takeBatch(database: Database): Promise<OutboxEntry[]> {
  return database.transaction(async (tx) => {
    const batch = await nextBatch(tx, PUSH_MAX_ACTIONS);
    const sentAt = nowIso();
    for (const { id, firstSentAt } of batch) {
      if (firstSentAt !== null) continue;
      await tx.run('UPDATE outbox SET first_sent_at = ? WHERE id = ?', [sentAt, id]);
    }
    return batch;
  });
}

// The API's own answer to a body it cannot read. Any other 400, such as a proxy's, says nothing
// about the actions.
const isUnreadable = (error: unknown) =>
  error instanceof ApiResponseError && error.status === 400 && error.code === 'invalid_request';

// Null when the server cannot read the batch.
async function send(
  { api, session }: Deps,
  entries: OutboxEntry[],
): Promise<ReceivedActionResult[] | null> {
  const actions = entries.map((entry) => entry.action);
  const response = await session.withToken(
    async (accessToken): Promise<ReceivedPushResponse | null> => {
      try {
        return await api.push(accessToken, { sentAt: nowIso(), actions });
      } catch (error) {
        // Caught here, so that an error of the session's own calls never refuses an action.
        if (isUnreadable(error)) return null;
        throw error;
      }
    },
  );
  if (!response) return null;
  const { results } = response;
  const isForBatch =
    results.length === entries.length && results.every(({ id }, i) => id === entries[i]!.id);
  if (!isForBatch) throw new ApiResponseError(200, null);
  return results;
}

// So that one action the server cannot read does not block the others.
async function sendOneByOne(deps: Deps, batch: OutboxEntry[]): Promise<number> {
  let answered = 0;
  for (const entry of batch) {
    // An earlier one's refusal may have refused this one.
    if (!(await isWaiting(deps.database, entry))) continue;
    const results = (await send(deps, [entry])) ?? [
      { id: entry.id, status: 'refused' as const, ...refusal('invalid_action') },
    ];
    await applyAnswers(deps.database, [entry], results);
    answered += 1;
  }
  return answered;
}

async function isWaiting(db: Queries, { id }: OutboxEntry): Promise<boolean> {
  return (await db.get("SELECT 1 FROM outbox WHERE id = ? AND status = 'waiting'", [id])) !== null;
}

// `results` are in the order of `entries`.
function applyAnswers(
  database: Database,
  entries: OutboxEntry[],
  results: ReceivedActionResult[],
): Promise<void> {
  return database.transaction(async (tx) => {
    const refused = new Set<string>();
    for (const [i, entry] of entries.entries()) {
      const result = results[i]!;
      if (result.status === 'accepted') {
        await tx.run('DELETE FROM outbox WHERE id = ?', [entry.id]);
        await kindOf(entry)?.accepted(tx, entry.action);
      } else {
        await refuse(tx, entry, result);
        refused.add(entry.id);
      }
    }
    // After all the answers, so that a dependent in the batch keeps its own.
    if (refused.size > 0) await refuseDependents(tx, refused);
  });
}

async function refuseDependents(tx: Queries, refused: Set<string>): Promise<void> {
  // One pass finds every depth: an action depends only on actions made before it.
  // -1 is no limit.
  for (const entry of await nextBatch(tx, -1)) {
    if (!entry.dependsOn.some((id) => refused.has(id))) continue;
    await refuse(tx, entry, refusal('depends_on_refused'));
    refused.add(entry.id);
  }
}

// The row first: the kind reads the outbox, and the refusal shows for as long as the row is there.
async function refuse(tx: Queries, entry: OutboxEntry, { code, reason }: Refusal): Promise<void> {
  await tx.run(
    "UPDATE outbox SET status = 'refused', refusal_code = ?, refusal_reason = ? WHERE id = ?",
    [code, reason || NO_REASON, entry.id],
  );
  await kindOf(entry)?.refused(tx, entry.action);
}
