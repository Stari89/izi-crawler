import type { JoinAnswer } from '@izi-crawler/shared';
import { useMemo } from 'react';

import type { AppData } from './app/app-data';
import { useRows } from './use-query';

// Someone's request to join a crawl the person is in, as the crawl's feed has it while it waits.
export type CrawlJoinRequest = {
  id: string;
  crawlId: string;
  // The name the person who asks has now. The server lets nobody ask without one.
  name: string;
  askedAt: string;
  // They were removed from this crawl before: only an admin may answer.
  removedEarlier: boolean;
};

type Row = {
  id: string;
  crawl_id: string;
  name: string;
  asked_at: string;
  removed_earlier: number;
};

// The requests that wait in this crawl and that this person may answer, oldest first: all of
// them for an admin; for any other member only when the crawl lets its members let people in,
// and never the request of someone who was removed earlier. None in a crawl that has ended or
// that the person left (the device keeps the rows it had then), and none for a plain member
// before the crawl's details have come (only an admin is known to answer then).
//
// The server sends a request only to whoever may answer it at that moment, and takes it away
// (a gone in the crawl's feed) when that changes, so the device should hold no other. The rule
// is applied here all the same, in the query, as a second net: a row the device still has for a
// moment (the role changed and the feed has not said so yet) reaches no screen. The server
// checks the answer itself.
export function useRequestsToAnswer(crawlId: string): CrawlJoinRequest[] | undefined {
  const rows = useRows<Row>(
    `SELECT r.id, r.crawl_id, r.name, r.asked_at, r.removed_earlier
     FROM crawl_join_requests r
     JOIN crawls c ON c.id = r.crawl_id AND c.ended_at IS NULL AND c.left_at IS NULL
     JOIN crawl_members m
       ON m.crawl_id = r.crawl_id AND m.person_id = (SELECT person_id FROM identity WHERE id = 1)
     LEFT JOIN crawl_details d ON d.crawl_id = r.crawl_id
     WHERE r.crawl_id = ?
       AND (m.is_admin = 1 OR (d.lets_in = 'members' AND r.removed_earlier = 0))
     ORDER BY r.asked_at, r.rowid`,
    [crawlId],
    ['crawl_join_requests', 'crawls', 'crawl_members', 'crawl_details', 'identity'],
  );
  return useMemo(
    () =>
      rows?.map((row) => ({
        id: row.id,
        crawlId: row.crawl_id,
        name: row.name,
        askedAt: row.asked_at,
        removedEarlier: row.removed_earlier === 1,
      })),
    [rows],
  );
}

// 'done': the server did it, and the sync that followed has brought it to this device: the
//   request is gone, and someone who was let in is among the members.
// 'done-unseen': the server did it, and this device shows it with the next sync.
// 'gone': the request no longer waits. It was answered already (by someone else, or by this
//   device in a call whose reply was lost), or the person who asked cancelled, or they are in
//   another crawl by now. The server does not say which.
// 'ended': the crawl has ended.
// 'not-allowed': this person may not answer (any more): who lets people in was changed.
// 'not-found': the server has no such crawl for this person: they are not in it any more.
// 'try-again': the crawl changed under the call three times over; nothing was answered.
// 'off': this database has no server to ask (a fixture, no API address, a lost key).
// 'unreached': no answer came. The server may have done it all the same: the next sync tells.
// 'failed': any other answer of the server.
export type AnswerJoinRequestOutcome =
  | 'done'
  | 'done-unseen'
  | 'gone'
  | 'ended'
  | 'not-allowed'
  | 'not-found'
  | 'try-again'
  | 'off'
  | 'unreached'
  | 'failed';

const REFUSALS: Partial<Record<string, AnswerJoinRequestOutcome>> = {
  request_gone: 'gone',
  crawl_ended: 'ended',
  not_admin: 'not-allowed',
  crawl_not_found: 'not-found',
  try_again: 'try-again',
};

// Lets the person who asked into the crawl, or declines. Needs a connection. The device writes
// nothing itself: the crawl's feed brings the new member and takes the request away (see `call`
// in app/app-data.ts). After a refusal the call has asked for a sync, which puts right what
// this device holds.
export async function answerJoinRequest(
  appData: Pick<AppData, 'call'>,
  crawlId: string,
  requestId: string,
  answer: JoinAnswer,
): Promise<AnswerJoinRequestOutcome> {
  const outcome = await appData.call((api, token) =>
    api.answerJoinRequest(token, crawlId, requestId, { answer }),
  );
  if (outcome.kind === 'ok') return outcome.synced ? 'done' : 'done-unseen';
  if (outcome.kind !== 'refused') return outcome.kind;
  return (outcome.code !== null && REFUSALS[outcome.code]) || 'failed';
}
