import { tokenMessage } from '@izi-crawler/shared';

import { nowIso } from '../clock';
import type { Database, Queries } from '../db/types';
import { signText } from '../identity/identity';
import type { KeyStore } from '../identity/key-store';
import { ApiResponseError, type SyncApi } from '../sync/api';

// Every table of the device's database. A migration that adds a table adds it here (a test
// compares this list with the schema).
export const DEVICE_TABLES = [
  'outbox',
  'removal_notices',
  'my_join_request',
  'crawl_join_requests',
  'check_ins',
  'crawl_places',
  'crawl_details',
  'crawl_members',
  'crawls',
  'feed_positions',
  'me',
  'identity',
  'meta',
] as const;

// Set before the server is asked to delete, and removed with everything else. While it is there
// the sync must not run: the server may have deleted the person already, and a sync would
// register them again.
const DELETE_REQUESTED = 'delete.requested';

export async function markDeleteRequested(db: Queries): Promise<void> {
  await db.run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [
    DELETE_REQUESTED,
    nowIso(),
  ]);
}

export async function unmarkDeleteRequested(db: Queries): Promise<void> {
  await db.run('DELETE FROM meta WHERE key = ?', [DELETE_REQUESTED]);
}

export async function isDeleteRequested(db: Queries): Promise<boolean> {
  return (await db.get('SELECT 1 FROM meta WHERE key = ?', [DELETE_REQUESTED])) !== null;
}

// Empties the device's database in one transaction: all of it, or none.
export async function clearDevice(database: Database): Promise<void> {
  await database.transaction(async (tx) => {
    for (const table of DEVICE_TABLES) await tx.run(`DELETE FROM ${table}`);
  });
}

// 'deleted': the server no longer has the person (it deleted now, or it had not known the device).
// 'not-deleted': the server took the device's new token and refused to delete: it still has everything.
// 'unreached': no token came, so the request to delete could not leave. Nothing
//   was deleted by this try; whether the server has the person is what it was before.
// 'unknown': the request to delete went out and no answer came: it may have deleted, or not.
export type ServerDeletion = 'deleted' | 'not-deleted' | 'unreached' | 'unknown';

// Asks the server to delete the device's person. It gets its own token and never registers: the
// sync's session would register a device the server does not know, which here means it is gone.
export async function deleteOnServer(deps: {
  api: SyncApi;
  keyStore: KeyStore;
  deviceId: string;
}): Promise<ServerDeletion> {
  const { api, keyStore, deviceId } = deps;
  let challenge: { challengeId: string; nonce: string };
  try {
    challenge = await api.challenge({ deviceId });
  } catch (error) {
    const isGone = error instanceof ApiResponseError && error.code === 'device_unknown';
    return isGone ? 'deleted' : 'unreached';
  }
  // No token says nothing either: an earlier request to delete that is still on its way may
  // have removed the device between the challenge and here.
  let accessToken: string;
  try {
    const signature = await signText(keyStore, tokenMessage(challenge));
    ({ accessToken } = await api.token({ challengeId: challenge.challengeId, signature }));
  } catch {
    return 'unreached';
  }
  try {
    await api.deleteMe(accessToken);
    return 'deleted';
  } catch (error) {
    if (!(error instanceof ApiResponseError)) return 'unknown';
    // A token made a moment ago is refused only when its device was deleted meanwhile.
    return error.status === 401 && error.code === 'token_invalid' ? 'deleted' : 'not-deleted';
  }
}
