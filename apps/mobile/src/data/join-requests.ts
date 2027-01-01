import { useMemo } from 'react';

import type { AppData } from './app/app-data';
import type { Database } from './db/types';
import { newId } from './ids';
import { isNameWaiting } from './me';
import { useRows } from './use-query';

// The person's own request to join a crawl, as their feed has it. It is all the device holds of
// a crawl the person is not in: what the card shows, who answers, and the code they asked with.
export type MyJoinRequest = {
  id: string;
  crawlId: string;
  code: string;
  crawlName: string | null;
  crawlStartedAt: string;
  // Null when whoever started it is gone or never gave a name.
  startedByName: string | null;
  // As it was when the record was written, not now.
  memberCount: number;
  answeredBy: 'admins' | 'members';
  // 'let-in' and 'ended' are a request's last word: the row stays until the next request, or,
  // for 'let-in', until the person is removed from that crawl.
  status: 'waiting' | 'declined' | 'let-in' | 'ended';
  askedAt: string;
  // The device holds this crawl, it is on and the person has not left it since: they were let
  // in and are in it now. Read with the request in one query, so a screen never sees "let in"
  // without the crawl.
  inCrawl: boolean;
};

type MyJoinRequestRow = {
  id: string;
  crawl_id: string;
  code: string;
  crawl_name: string | null;
  crawl_started_at: string;
  started_by_name: string | null;
  member_count: number;
  answered_by: string;
  status: string;
  asked_at: string;
  in_crawl: number;
};

// Null when the person has asked nowhere, or the last request was cancelled or closed.
export function useMyJoinRequest(): MyJoinRequest | null | undefined {
  const rows = useRows<MyJoinRequestRow>(
    `SELECT r.*,
            EXISTS (SELECT 1 FROM crawls c
                    WHERE c.id = r.crawl_id AND c.ended_at IS NULL AND c.left_at IS NULL) AS in_crawl
     FROM my_join_request r LIMIT 1`,
    [],
    ['my_join_request', 'crawls'],
  );
  return useMemo(() => {
    if (!rows) return undefined;
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      crawlId: row.crawl_id,
      code: row.code,
      crawlName: row.crawl_name,
      crawlStartedAt: row.crawl_started_at,
      startedByName: row.started_by_name,
      memberCount: row.member_count,
      // A value a later server may add counts as the stricter one.
      answeredBy: row.answered_by === 'members' ? 'members' : 'admins',
      status: row.status as MyJoinRequest['status'],
      askedAt: row.asked_at,
      inCrawl: row.in_crawl === 1,
    };
  }, [rows]);
}

// What someone with a code may see of its crawl before they are let in.
export type InvitedCrawl = {
  name: string | null;
  startedAt: string;
  startedByName: string | null;
  memberCount: number;
};

// 'not-found': no crawl that is on has this code. It may have ended.
// 'too-many-tries': the device tried too many wrong codes; right ones are refused too for a while.
// 'off': this database has no server to ask (a fixture, no API address, a lost key).
// 'unreached': no answer came.
// 'failed': any other answer of the server.
export type InviteLookUp =
  | { kind: 'found'; crawl: InvitedCrawl }
  | { kind: 'not-found' | 'too-many-tries' | 'off' | 'unreached' | 'failed' };

// Needs a connection, and registers a device the server does not know yet: so a screen calls
// this only when the person asked for it. `code` has a code's shape (`parseInviteCode`). The
// answer is stored nowhere.
export async function lookUpInvite(
  appData: Pick<AppData, 'call'>,
  code: string,
): Promise<InviteLookUp> {
  // It changes nothing on the server, so no sync follows it.
  const outcome = await appData.call((api, token) => api.lookUpInvite(token, { code }), {
    thenSync: false,
  });
  if (outcome.kind === 'ok') return { kind: 'found', crawl: outcome.value.crawl };
  if (outcome.kind !== 'refused') return { kind: outcome.kind };
  if (outcome.code === 'invite_not_found') return { kind: 'not-found' };
  return { kind: outcome.code === 'too_many_tries' ? 'too-many-tries' : 'failed' };
}

// 'asked': the request waits, and the sync that followed has brought it to this device.
// 'asked-unseen': the request waits on the server, and this device shows it with the next sync.
// 'name-not-sent': the person's name waits to be sent and could not be, and a request carries
//   it. Nothing was asked.
// 'name-missing': the server has no name for the person (it refused the one the device holds,
//   or there is none). Nothing was asked.
// 'not-found', 'too-many-tries': as for a look-up.
// 'in-crawl': the person is in a crawl that is on.
// 'waiting-elsewhere': the person waits to be let into another crawl, and cancels that first.
// 'full': the crawl has as many waiting requests as it may have.
// 'try-again': the crawl changed under the call three times over; nothing was asked.
// 'off', 'unreached', 'failed': as for a look-up. After 'unreached' the request may wait all the
//   same: the next sync tells.
export type AskToJoinOutcome =
  | 'asked'
  | 'asked-unseen'
  | 'name-not-sent'
  | 'name-missing'
  | 'not-found'
  | 'too-many-tries'
  | 'in-crawl'
  | 'waiting-elsewhere'
  | 'full'
  | 'try-again'
  | 'off'
  | 'unreached'
  | 'failed';

const ASK_REFUSALS: Partial<Record<string, AskToJoinOutcome>> = {
  invite_not_found: 'not-found',
  too_many_tries: 'too-many-tries',
  name_required: 'name-missing',
  already_in_crawl: 'in-crawl',
  request_open: 'waiting-elsewhere',
  requests_full: 'full',
  try_again: 'try-again',
};

// Asks to join the crawl that has this code. Needs a connection. The device writes nothing
// itself: the person's feed brings the request (see `call` in app/app-data.ts).
// The name goes through the outbox and the request does not, so a name that still waits is sent
// first; the request would carry the name the server has.
// Each try has a new request ID: the server answers a second ask in the same crawl with the
// request that waits there.
export async function askToJoin(
  appData: Pick<AppData, 'call' | 'syncNow'>,
  database: Database,
  code: string,
): Promise<AskToJoinOutcome> {
  if (await isNameWaiting(database)) {
    await appData.syncNow();
    if (await isNameWaiting(database)) return 'name-not-sent';
  }
  const requestId = newId();
  const outcome = await appData.call((api, token) => api.askToJoin(token, { requestId, code }));
  if (outcome.kind === 'ok') return outcome.synced ? 'asked' : 'asked-unseen';
  if (outcome.kind !== 'refused') return outcome.kind;
  return (outcome.code !== null && ASK_REFUSALS[outcome.code]) || 'failed';
}

// 'gone': the server has no such request any more, and the sync that followed has taken it off
//   this device.
// 'gone-unseen': the same on the server; this device shows it with the next sync.
// 'try-again': the crawl changed under the call three times over; the request is still there.
// 'off', 'unreached', 'failed': as for a look-up.
export type CancelJoinRequestOutcome =
  'gone' | 'gone-unseen' | 'try-again' | 'off' | 'unreached' | 'failed';

// Cancels the person's waiting request, or closes their declined one. Needs a connection. A
// request the server no longer has is done.
export async function cancelJoinRequest(
  appData: Pick<AppData, 'call'>,
  requestId: string,
): Promise<CancelJoinRequestOutcome> {
  const outcome = await appData.call((api, token) => api.cancelJoinRequest(token, requestId));
  if (outcome.kind === 'ok') return outcome.synced ? 'gone' : 'gone-unseen';
  if (outcome.kind !== 'refused') return outcome.kind;
  return outcome.code === 'try_again' ? 'try-again' : 'failed';
}
