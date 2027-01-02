import type { Queries } from '../db/types';
import { markRegistered } from '../identity/identity';
import { sendNameAgain } from '../me';
import { restartPersonFeed } from './pull';

// The server accepted these, and no pull has brought them back yet.
const UNSEEN = 'pending_action_id IS NOT NULL AND pending_action_id NOT IN (SELECT id FROM outbox)';

// The server no longer knows this device or its person, who registers again as a new one. Runs in
// one transaction, before that. What is still in the outbox stays and is sent to the new person.
export async function forgottenByServer(tx: Queries): Promise<void> {
  await markRegistered(tx, false);
  // The new feed starts from 1, and could grow past the stored position before the next pull.
  await restartPersonFeed(tx);
  // Deleted on the server, and never in a feed: no answer would ever say that they are gone.
  await tx.run(
    `DELETE FROM crawl_members WHERE crawl_id IN (SELECT id FROM crawls WHERE ${UNSEEN})`,
  );
  await tx.run(
    `DELETE FROM crawl_details WHERE crawl_id IN (SELECT id FROM crawls WHERE ${UNSEEN})`,
  );
  await tx.run(
    `DELETE FROM crawl_join_requests WHERE crawl_id IN (SELECT id FROM crawls WHERE ${UNSEEN})`,
  );
  await tx.run(`DELETE FROM check_ins WHERE crawl_id IN (SELECT id FROM crawls WHERE ${UNSEEN})`);
  await tx.run(
    `DELETE FROM crawl_places WHERE crawl_id IN (SELECT id FROM crawls WHERE ${UNSEEN})`,
  );
  // What waits to be sent into them would go to a person who is in no such crawl.
  await tx.run(`DELETE FROM outbox WHERE crawl_id IN (SELECT id FROM crawls WHERE ${UNSEEN})`);
  await tx.run(`DELETE FROM crawls WHERE ${UNSEEN}`);
  // A notice that is hidden because the person was let back in is over. The crawl goes with the
  // next pull, which tells the new person nothing of it, and the notice would show again.
  await tx.run('UPDATE removal_notices SET closed = 1 WHERE crawl_id IN (SELECT id FROM crawls)');
  // The request was the old person's: the new one has none, and no feed would say it is gone.
  await tx.run('DELETE FROM my_join_request');
  // Or the new person's profile, which has no name, would take it away.
  await sendNameAgain(tx);
}
