import type { Database } from '../db/types';
import { ApiUnreachableError, type SyncApi } from './api';
import { pullFeeds } from './pull';
import { pushOutbox } from './push';
import type { Session } from './session';

// One cycle: push, then pull. With no connection there is no pull either. Any other error of the
// push must not keep the server's changes away: the pull runs, and then the push's error is thrown.
export async function syncOnce(deps: {
  database: Database;
  api: SyncApi;
  session: Session;
}): Promise<void> {
  try {
    await pushOutbox(deps);
  } catch (pushError) {
    if (!(pushError instanceof ApiUnreachableError)) {
      // The push's error is the one to report, also when the pull fails too.
      await pullFeeds(deps).catch(() => undefined);
    }
    throw pushError;
  }
  await pullFeeds(deps);
}
