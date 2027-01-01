import type { ApiErrorCode } from '@izi-crawler/shared';

import type { CallOutcome } from './app/app-data';
import { saveCrawlSettings } from './crawl-settings';
import type { SyncApi } from './sync/api';

const CRAWL = '00000000-0000-7000-8000-000000000001';

// An `AppData.call` that answers `outcome`, and the bodies the API was given.
function appDataThat(outcome: CallOutcome<object>) {
  const bodies: unknown[] = [];
  const api = {
    changeCrawlSettings: async (token: string, crawlId: string, body: unknown) => {
      bodies.push({ token, crawlId, body });
      return {};
    },
  } as unknown as SyncApi;
  const call = jest.fn(async (make: (api: SyncApi, token: string) => Promise<unknown>) => {
    await make(api, 't1');
    return outcome;
  });
  return { appData: { call } as never, bodies, call };
}

const ok = (synced: boolean): CallOutcome<object> => ({ kind: 'ok', value: {}, synced });
const refusedWith = (status: number, code: ApiErrorCode | null): CallOutcome<object> => ({
  kind: 'refused',
  status,
  code,
});

it('sends a trimmed name and who lets people in, with the token it is given', async () => {
  const { appData, bodies } = appDataThat(ok(true));
  await expect(
    saveCrawlSettings(appData, CRAWL, { name: '  Stag night ', letsIn: 'members' }),
  ).resolves.toBe('saved');
  expect(bodies).toEqual([
    { token: 't1', crawlId: CRAWL, body: { name: 'Stag night', letsIn: 'members' } },
  ]);
});

it('sends only what changes', async () => {
  const { appData, bodies } = appDataThat(ok(true));
  await saveCrawlSettings(appData, CRAWL, { letsIn: 'admins' });
  expect(bodies).toMatchObject([{ body: { letsIn: 'admins' } }]);
  expect(Object.keys((bodies[0] as { body: object }).body)).toEqual(['letsIn']);
});

it.each([null, '', '   '])('takes the name away for %p', async (name) => {
  const { appData, bodies } = appDataThat(ok(true));
  await saveCrawlSettings(appData, CRAWL, { name });
  expect(bodies).toMatchObject([{ body: { name: null } }]);
});

it('asks nothing for a name that is too long', async () => {
  const { appData, call } = appDataThat(ok(true));
  await expect(saveCrawlSettings(appData, CRAWL, { name: 'x'.repeat(41) })).resolves.toBe(
    'bad-name',
  );
  expect(call).not.toHaveBeenCalled();
  await expect(saveCrawlSettings(appData, CRAWL, { name: ` ${'x'.repeat(40)} ` })).resolves.toBe(
    'saved',
  );
});

it.each<[CallOutcome<object>, string]>([
  [ok(true), 'saved'],
  [ok(false), 'saved-unseen'],
  [{ kind: 'off' }, 'off'],
  [{ kind: 'unreached' }, 'unreached'],
  [refusedWith(403, 'not_admin'), 'not-admin'],
  [refusedWith(404, 'crawl_not_found'), 'not-found'],
  [refusedWith(409, 'crawl_ended'), 'ended'],
  [refusedWith(409, 'try_again'), 'try-again'],
  [refusedWith(400, 'invalid_request'), 'failed'],
  [refusedWith(400, 'malformed_request'), 'failed'],
  [refusedWith(404, 'not_found'), 'failed'],
  [refusedWith(413, 'body_too_large'), 'failed'],
  [refusedWith(429, 'too_many_tries'), 'failed'],
  [refusedWith(500, 'internal_error'), 'failed'],
  [refusedWith(500, null), 'failed'],
])('%j is %s', async (outcome, expected) => {
  const { appData } = appDataThat(outcome);
  await expect(saveCrawlSettings(appData, CRAWL, { name: 'x' })).resolves.toBe(expected);
});
