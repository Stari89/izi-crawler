import type { ApiErrorCode, LeaveCrawlResponse } from '@izi-crawler/shared';

import type { CallOutcome } from './app/app-data';
import { leaveCrawl } from './leaving';
import type { SyncApi } from './sync/api';

const CRAWL = '00000000-0000-7000-8000-000000000001';
const ANSWER: LeaveCrawlResponse = {
  crawl: {
    id: CRAWL,
    name: null,
    startedAt: '2026-12-31T18:00:00.000Z',
    endedAt: null,
    leftAt: '2026-12-31T19:00:00.000Z',
  },
};

// An `AppData.call` that answers `outcome`, and what the API was asked.
function appDataThat(outcome: CallOutcome<LeaveCrawlResponse>) {
  const asked: unknown[] = [];
  const api = {
    leaveCrawl: async (token: string, crawlId: string) => {
      asked.push({ token, crawlId });
      return ANSWER;
    },
  } as unknown as SyncApi;
  const call = jest.fn(async (make: (api: SyncApi, token: string) => Promise<unknown>) => {
    await make(api, 't1');
    return outcome;
  });
  return { appData: { call } as never, asked };
}

const ok = (synced: boolean): CallOutcome<LeaveCrawlResponse> => ({
  kind: 'ok',
  value: ANSWER,
  synced,
});
const refusedWith = (status: number, code: ApiErrorCode | null): CallOutcome<never> => ({
  kind: 'refused',
  status,
  code,
});

it('asks the server to take the person out of the crawl, with the token it is given', async () => {
  const { appData, asked } = appDataThat(ok(true));
  await expect(leaveCrawl(appData, CRAWL)).resolves.toBe('left');
  expect(asked).toEqual([{ token: 't1', crawlId: CRAWL }]);
});

it.each<[CallOutcome<LeaveCrawlResponse>, string]>([
  [ok(true), 'left'],
  [ok(false), 'left-unseen'],
  [{ kind: 'off' }, 'off'],
  [{ kind: 'unreached' }, 'unreached'],
  [refusedWith(404, 'crawl_not_found'), 'not-found'],
  [refusedWith(409, 'crawl_ended'), 'ended'],
  [refusedWith(409, 'try_again'), 'try-again'],
  [refusedWith(400, 'invalid_request'), 'failed'],
  [refusedWith(500, null), 'failed'],
])('%j is %s', async (outcome, expected) => {
  const { appData } = appDataThat(outcome);
  await expect(leaveCrawl(appData, CRAWL)).resolves.toBe(expected);
});
