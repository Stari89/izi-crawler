import type { AppData } from './app/app-data';

// 'left': the server took the person out of the crawl, and the sync that followed has brought
//   it to this device: the crawl is a past crawl here.
// 'left-unseen': the server did it, and this device shows it with the next sync.
// 'ended': the crawl had ended already. Nobody leaves an ended crawl: it is a past crawl.
// 'not-found': the server has no such crawl for this person: they were removed from it, or it
//   is gone.
// 'try-again': the crawl changed under the call three times over; the person is still in it.
// 'off': this database has no server to ask (a fixture, no API address, a lost key).
// 'unreached': no answer came. The server may have done it all the same: the next sync tells.
// 'failed': any other answer of the server.
export type LeaveCrawlOutcome =
  'left' | 'left-unseen' | 'ended' | 'not-found' | 'try-again' | 'off' | 'unreached' | 'failed';

const REFUSALS: Partial<Record<string, LeaveCrawlOutcome>> = {
  crawl_ended: 'ended',
  crawl_not_found: 'not-found',
  try_again: 'try-again',
};

// "Leave the crawl". Needs a connection. The device writes nothing itself: the person's feed
// says when they left, and the crawl's feed stops at that moment (see `call` in
// app/app-data.ts). The call is safe to make twice: someone who left already is answered as
// done. It is never made again by itself.
export async function leaveCrawl(
  appData: Pick<AppData, 'call'>,
  crawlId: string,
): Promise<LeaveCrawlOutcome> {
  const outcome = await appData.call((api, token) => api.leaveCrawl(token, crawlId));
  if (outcome.kind === 'ok') return outcome.synced ? 'left' : 'left-unseen';
  if (outcome.kind !== 'refused') return outcome.kind;
  return (outcome.code !== null && REFUSALS[outcome.code]) || 'failed';
}
