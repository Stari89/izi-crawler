import { unnamedCrawlName } from '@izi-crawler/shared';
import { useMemo } from 'react';

import { nowIso } from './clock';
import type { Database } from './db/types';
import { readIdentity } from './identity/identity';
import { newId } from './ids';
import type { ActionKind } from './outbox/action-kinds';
import { enqueue, type EntryStatus, type SendState, sendStateOf } from './outbox/entries';
import { useRows } from './use-query';

export type Crawl = {
  id: string;
  name: string | null;
  startedAt: string;
  endedAt: string | null;
  // When this person left it. The device then holds the crawl as it was at that moment, and all
  // of it once it has ended. Null for a member, and again for someone who was let back in.
  leftAt: string | null;
  sendState: SendState;
  refusalReason: string | null;
  // The outbox entry of the start while it has one, waiting or refused: what `discard` takes.
  // Null also for a start the server took whose record has not come back yet.
  startActionId: string | null;
  // The start is waiting and a push request went out with it once: it may have reached the server,
  // so it cannot be discarded until the server answers.
  startOnItsWay: boolean;
};

export type CrawlMember = {
  crawlId: string;
  personId: string;
  name: string | null;
  isAdmin: boolean;
  joinedAt: string;
};

// What the members of a crawl know about it besides its record. The device has none for a crawl
// whose start has not come back from the server yet, and may have none right after the update
// that brought the table.
export type CrawlDetails = {
  // The code whoever wants to join types. Null for a crawl that has ended: it has no code.
  inviteCode: string | null;
  letsIn: 'admins' | 'members';
  // Null when whoever started it is gone or never gave a name.
  startedByName: string | null;
};

type CrawlRow = {
  id: string;
  name: string | null;
  started_at: string;
  ended_at: string | null;
  left_at: string | null;
  pending_action_id: string | null;
  status: EntryStatus | null;
  refusal_reason: string | null;
  first_sent_at: string | null;
};

const CRAWL_COLUMNS =
  'c.id, c.name, c.started_at, c.ended_at, c.left_at, c.pending_action_id, o.status, o.refusal_reason, o.first_sent_at';

const toCrawl = (row: CrawlRow): Crawl => ({
  id: row.id,
  name: row.name,
  startedAt: row.started_at,
  endedAt: row.ended_at,
  leftAt: row.left_at,
  sendState: sendStateOf(row.pending_action_id, row.status),
  refusalReason: row.refusal_reason,
  startActionId: row.status === null ? null : row.pending_action_id,
  startOnItsWay: row.status === 'waiting' && row.first_sent_at !== null,
});

// The name a crawl shows: its own, or one made from when it started, on this device's clock.
export function crawlTitle(crawl: Pick<Crawl, 'name' | 'startedAt'>): string {
  if (crawl.name !== null) return crawl.name;
  return unnamedCrawlName(crawl.startedAt, -new Date(crawl.startedAt).getTimezoneOffset());
}

// The crawl is over for this person: it ended, or they left it. Such a crawl is a past crawl.
export function isOver(crawl: Pick<Crawl, 'endedAt' | 'leftAt'>): boolean {
  return crawl.endedAt !== null || crawl.leftAt !== null;
}

// The person is in this crawl now: it is on, they have not left it, and its start was not
// refused.
export function isIn(crawl: Pick<Crawl, 'endedAt' | 'leftAt' | 'sendState'>): boolean {
  return !isOver(crawl) && crawl.sendState !== 'refused';
}

// The crawl the person is in, if any. A person is in at most one (startCrawl has the same rule
// in SQL).
export function activeCrawl(crawls: readonly Crawl[]): Crawl | null {
  return crawls.find(isIn) ?? null;
}

// Newest start first.
export function useCrawls(): Crawl[] | undefined {
  const rows = useRows<CrawlRow>(
    `SELECT ${CRAWL_COLUMNS}
     FROM crawls c LEFT JOIN outbox o ON o.id = c.pending_action_id
     ORDER BY c.started_at DESC`,
    [],
    ['crawls', 'outbox'],
  );
  return useMemo(() => rows?.map(toCrawl), [rows]);
}

type CrawlWithMemberRow = CrawlRow & {
  details_crawl_id: string | null;
  invite_code: string | null;
  lets_in: string | null;
  started_by_name: string | null;
  person_id: string | null;
  member_name: string | null;
  is_admin: number | null;
  joined_at: string | null;
};

// Null when the device has no such crawl. One query, so the crawl and its members always match.
export function useCrawl(
  id: string,
): { crawl: Crawl; members: CrawlMember[]; details: CrawlDetails | null } | null | undefined {
  const rows = useRows<CrawlWithMemberRow>(
    `SELECT ${CRAWL_COLUMNS}, m.person_id, m.name AS member_name, m.is_admin, m.joined_at,
            d.crawl_id AS details_crawl_id, d.invite_code, d.lets_in, d.started_by_name
     FROM crawls c
     LEFT JOIN outbox o ON o.id = c.pending_action_id
     LEFT JOIN crawl_members m ON m.crawl_id = c.id
     LEFT JOIN crawl_details d ON d.crawl_id = c.id
     WHERE c.id = ?
     ORDER BY m.joined_at`,
    [id],
    ['crawls', 'crawl_members', 'crawl_details', 'outbox'],
  );
  return useMemo(() => {
    if (!rows) return undefined;
    const first = rows[0];
    if (!first) return null;
    const members = rows.flatMap((row) =>
      row.person_id === null || row.joined_at === null
        ? []
        : {
            crawlId: row.id,
            personId: row.person_id,
            name: row.member_name,
            isAdmin: row.is_admin === 1,
            joinedAt: row.joined_at,
          },
    );
    return { crawl: toCrawl(first), members, details: toDetails(first) };
  }, [rows]);
}

function toDetails(row: CrawlWithMemberRow): CrawlDetails | null {
  if (row.details_crawl_id === null) return null;
  return {
    // An ended crawl shows no code, whatever the row says: the end may have been written on
    // this device before the feed took the code away. Nor does a crawl the person left: the
    // device keeps the row as it was, and the code in it is a member's to show.
    inviteCode: row.ended_at === null && row.left_at === null ? row.invite_code : null,
    // A value a later server may add counts as the stricter one.
    letsIn: row.lets_in === 'members' ? 'members' : 'admins',
    startedByName: row.started_by_name,
  };
}

export class AlreadyInCrawlError extends Error {
  constructor() {
    super('You are already in a crawl');
    this.name = 'AlreadyInCrawlError';
  }
}

export function startCrawl(database: Database): Promise<string> {
  return database.transaction(async (tx) => {
    const identity = await readIdentity(tx);
    if (!identity) throw new Error('Starting a crawl needs an identity');
    const active = await tx.get(
      `SELECT 1 FROM crawls c LEFT JOIN outbox o ON o.id = c.pending_action_id
       WHERE c.ended_at IS NULL AND c.left_at IS NULL AND o.status IS NOT 'refused' LIMIT 1`,
    );
    if (active) throw new AlreadyInCrawlError();

    const crawlId = newId();
    const id = newId();
    const happenedAt = nowIso();
    const me = await tx.get<{ name: string | null }>('SELECT name FROM me WHERE id = 1');
    await tx.run('INSERT INTO crawls (id, started_at, pending_action_id) VALUES (?, ?, ?)', [
      crawlId,
      happenedAt,
      id,
    ]);
    await tx.run(
      `INSERT INTO crawl_members (crawl_id, person_id, name, is_admin, joined_at, pending_action_id)
       VALUES (?, ?, ?, 1, ?, ?)`,
      [crawlId, identity.personId, me?.name ?? null, happenedAt, id],
    );
    await enqueue(tx, { id, type: 'start-crawl', happenedAt, crawlId });
    return crawlId;
  });
}

export const startCrawlKind: ActionKind = {
  type: 'start-crawl',
  async discard(tx, action) {
    if (action.type !== 'start-crawl') return;
    await tx.run('DELETE FROM crawl_members WHERE crawl_id = ?', [action.crawlId]);
    await tx.run('DELETE FROM crawl_details WHERE crawl_id = ?', [action.crawlId]);
    await tx.run('DELETE FROM crawl_join_requests WHERE crawl_id = ?', [action.crawlId]);
    // The check-ins made in it went just before, each with its own entry: they depend on the
    // start. These take whatever is left.
    await tx.run('DELETE FROM check_ins WHERE crawl_id = ?', [action.crawlId]);
    await tx.run('DELETE FROM crawl_places WHERE crawl_id = ?', [action.crawlId]);
    await tx.run('DELETE FROM crawls WHERE id = ?', [action.crawlId]);
  },
  // The feed brings the accepted crawl's rows. A refused crawl stays, for the screen to show it.
  async accepted() {},
  async refused() {},
};
