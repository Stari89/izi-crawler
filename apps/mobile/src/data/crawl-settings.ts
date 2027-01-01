import { type CrawlSettingsRequest, nameSchema } from '@izi-crawler/shared';

import type { AppData } from './app/app-data';

// What an admin changes of a crawl that is on. A key that is left out stays as it is.
export type CrawlSettingsChange = {
  // As typed: trimmed here. Null or nothing but spaces takes the name away, and the crawl
  // shows the name made from its start.
  name?: string | null;
  letsIn?: 'admins' | 'members';
};

// 'saved': the server has it, and the sync that followed has brought it to this device.
// 'saved-unseen': the server has it, and this device shows it with the next sync.
// 'off': this database has no server to ask (a fixture, no API address, a lost key).
// 'unreached': no answer came. The change may have been made all the same: the next sync tells.
// 'bad-name': the name is too long. Nothing was asked.
// 'not-admin', 'not-found', 'ended', 'try-again': the server's refusals. 'try-again' is the
// crawl having changed under the call three times over; nothing was saved.
// 'failed': any other answer of the server.
export type SaveCrawlSettingsOutcome =
  | 'saved'
  | 'saved-unseen'
  | 'off'
  | 'unreached'
  | 'bad-name'
  | 'not-admin'
  | 'not-found'
  | 'ended'
  | 'try-again'
  | 'failed';

const REFUSALS: Partial<Record<string, SaveCrawlSettingsOutcome>> = {
  not_admin: 'not-admin',
  crawl_not_found: 'not-found',
  crawl_ended: 'ended',
  try_again: 'try-again',
};

// Needs a connection. The device writes nothing itself: the feeds bring what the server saved
// (see `call` in app/app-data.ts).
export async function saveCrawlSettings(
  appData: Pick<AppData, 'call'>,
  crawlId: string,
  change: CrawlSettingsChange,
): Promise<SaveCrawlSettingsOutcome> {
  const body: CrawlSettingsRequest = {};
  if (change.name !== undefined) {
    const name = change.name?.trim() ?? '';
    if (name === '') {
      body.name = null;
    } else {
      const parsed = nameSchema.safeParse(name);
      if (!parsed.success) return 'bad-name';
      body.name = parsed.data;
    }
  }
  if (change.letsIn !== undefined) body.letsIn = change.letsIn;

  const outcome = await appData.call((api, token) => api.changeCrawlSettings(token, crawlId, body));
  if (outcome.kind === 'ok') return outcome.synced ? 'saved' : 'saved-unseen';
  if (outcome.kind !== 'refused') return outcome.kind;
  return (outcome.code !== null && REFUSALS[outcome.code]) || 'failed';
}
