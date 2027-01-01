// The same steps against the fake server and against the real API. Only tests import this.
import { startCrawl } from '../../crawls';
import type { Database } from '../../db/types';
import { ensureIdentity, readIdentity } from '../../identity/identity';
import type { KeyStore } from '../../identity/key-store';
import { setName } from '../../me';
import type { SyncApi } from '../api';
import { createSession } from '../session';
import { syncOnce } from '../sync-once';

export async function registerNameStartPull(deps: {
  database: Database;
  api: SyncApi;
  keyStore: KeyStore;
}): Promise<{ personId: string; crawlId: string }> {
  const { database, api, keyStore } = deps;
  const { personId } = await ensureIdentity(database, keyStore);
  await setName(database, 'Ana');
  const crawlId = await startCrawl(database);
  await syncOnce({ database, api, session: createSession(deps) });

  expect(await readIdentity(database)).toMatchObject({ personId, registered: true });
  expect(await database.all('SELECT * FROM outbox')).toEqual([]);
  expect(await database.all('SELECT name, server_name, name_action_id FROM me')).toEqual([
    { name: 'Ana', server_name: 'Ana', name_action_id: null },
  ]);
  expect(await database.all('SELECT id, pending_action_id FROM crawls')).toEqual([
    { id: crawlId, pending_action_id: null },
  ]);
  expect(
    await database.all(
      'SELECT crawl_id, person_id, name, is_admin, pending_action_id FROM crawl_members',
    ),
  ).toEqual([
    { crawl_id: crawlId, person_id: personId, name: 'Ana', is_admin: 1, pending_action_id: null },
  ]);
  // The crawl's details came with it: the code the server made, and who started it.
  expect(await database.all('SELECT * FROM crawl_details')).toEqual([
    {
      crawl_id: crawlId,
      invite_code: expect.stringMatching(/^[2-9A-HJ-NP-Z]{6}$/),
      lets_in: 'admins',
      started_by_name: 'Ana',
    },
  ]);
  for (const feed of ['person', crawlId]) {
    const row = await database.get<{ position: number }>(
      'SELECT position FROM feed_positions WHERE feed = ?',
      [feed],
    );
    expect(row?.position).toBeGreaterThan(0);
  }
  return { personId, crawlId };
}
