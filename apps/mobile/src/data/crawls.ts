import { useMemo } from 'react';

import { nowIso } from './clock';
import type { Database } from './db/types';
import { readIdentity } from './identity/identity';
import { newId } from './ids';
import type { ActionKind } from './outbox/action-kinds';
import { enqueue, type EntryStatus, type SendState, sendStateOf } from './outbox/entries';
import { useQuery } from './use-query';

export type Crawl = {
  id: string;
  name: string | null;
  startedAt: string;
  endedAt: string | null;
  sendState: SendState;
  refusalReason: string | null;
};

export type CrawlMember = {
  crawlId: string;
  personId: string;
  name: string | null;
  isAdmin: boolean;
  joinedAt: string;
};

type CrawlRow = {
  id: string;
  name: string | null;
  started_at: string;
  ended_at: string | null;
  pending_action_id: string | null;
  status: EntryStatus | null;
  refusal_reason: string | null;
};

const CRAWL_COLUMNS =
  'c.id, c.name, c.started_at, c.ended_at, c.pending_action_id, o.status, o.refusal_reason';

const toCrawl = (row: CrawlRow): Crawl => ({
  id: row.id,
  name: row.name,
  startedAt: row.started_at,
  endedAt: row.ended_at,
  sendState: sendStateOf(row.pending_action_id, row.status),
  refusalReason: row.refusal_reason,
});

// Newest start first.
export function useCrawls(): Crawl[] | undefined {
  const { rows } = useQuery<CrawlRow>(
    `SELECT ${CRAWL_COLUMNS}
     FROM crawls c LEFT JOIN outbox o ON o.id = c.pending_action_id
     ORDER BY c.started_at DESC`,
    [],
    ['crawls', 'outbox'],
  );
  return useMemo(() => rows?.map(toCrawl), [rows]);
}

type CrawlWithMemberRow = CrawlRow & {
  person_id: string | null;
  member_name: string | null;
  is_admin: number | null;
  joined_at: string | null;
};

// Null when the device has no such crawl. One query, so the crawl and its members always match.
export function useCrawl(id: string): { crawl: Crawl; members: CrawlMember[] } | null | undefined {
  const { rows } = useQuery<CrawlWithMemberRow>(
    `SELECT ${CRAWL_COLUMNS}, m.person_id, m.name AS member_name, m.is_admin, m.joined_at
     FROM crawls c
     LEFT JOIN outbox o ON o.id = c.pending_action_id
     LEFT JOIN crawl_members m ON m.crawl_id = c.id
     WHERE c.id = ?
     ORDER BY m.joined_at`,
    [id],
    ['crawls', 'crawl_members', 'outbox'],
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
    return { crawl: toCrawl(first), members };
  }, [rows]);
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
       WHERE c.ended_at IS NULL AND o.status IS NOT 'refused' LIMIT 1`,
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
    await tx.run('DELETE FROM crawls WHERE id = ?', [action.crawlId]);
  },
  // The feed brings the accepted crawl's rows. A refused crawl stays, for the screen to show it.
  async accepted() {},
  async refused() {},
};
