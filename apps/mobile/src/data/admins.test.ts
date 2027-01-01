import type { ApiErrorCode } from '@izi-crawler/shared';

import { makeAdmin, removeMember, stepDown } from './admins';
import type { CallOutcome } from './app/app-data';
import type { SyncApi } from './sync/api';

const CRAWL = '00000000-0000-7000-8000-000000000001';
const BOR = '00000000-0000-7000-8000-000000000002';

// An `AppData.call` that answers `outcome`, and what the API was asked.
function appDataThat(outcome: CallOutcome<unknown>) {
  const asked: unknown[] = [];
  const note =
    (call: string) =>
    async (token: string, crawlId: string, personId?: string): Promise<object> => {
      asked.push(
        personId === undefined ? { call, token, crawlId } : { call, token, crawlId, personId },
      );
      return {};
    };
  const api = {
    removeMember: note('removeMember'),
    makeAdmin: note('makeAdmin'),
    stepDown: note('stepDown'),
  } as unknown as SyncApi;
  const call = jest.fn(async (make: (api: SyncApi, token: string) => Promise<unknown>) => {
    await make(api, 't1');
    return outcome;
  });
  return { appData: { call } as never, asked, call };
}

const ok = (synced: boolean): CallOutcome<unknown> => ({ kind: 'ok', value: {}, synced });
const refusedWith = (status: number, code: ApiErrorCode | null): CallOutcome<never> => ({
  kind: 'refused',
  status,
  code,
});

// What all three make of an answer that is not their own.
const COMMON: [CallOutcome<unknown>, string][] = [
  [{ kind: 'off' }, 'off'],
  [{ kind: 'unreached' }, 'unreached'],
  [refusedWith(404, 'crawl_not_found'), 'not-found'],
  [refusedWith(409, 'crawl_ended'), 'ended'],
  [refusedWith(409, 'try_again'), 'try-again'],
  [refusedWith(400, 'invalid_request'), 'failed'],
  [refusedWith(500, null), 'failed'],
];

describe('removing a member', () => {
  it('asks the server once, with the token it is given, and with a sync after', async () => {
    const { appData, asked, call } = appDataThat(ok(true));
    await expect(removeMember(appData, CRAWL, BOR)).resolves.toBe('removed');
    expect(asked).toEqual([{ call: 'removeMember', token: 't1', crawlId: CRAWL, personId: BOR }]);
    // No `thenSync: false`: the feeds bring the change.
    expect(call.mock.calls[0]).toHaveLength(1);
  });

  it.each<[CallOutcome<unknown>, string]>([
    [ok(true), 'removed'],
    [ok(false), 'removed-unseen'],
    [refusedWith(403, 'target_is_admin'), 'is-admin'],
    [refusedWith(403, 'not_admin'), 'not-admin'],
    // Not its own: the server never answers a removal with these.
    [refusedWith(409, 'member_gone'), 'failed'],
    [refusedWith(409, 'only_admin'), 'failed'],
    ...COMMON,
  ])('%j is %s', async (outcome, expected) => {
    const { appData, asked } = appDataThat(outcome);
    await expect(removeMember(appData, CRAWL, BOR)).resolves.toBe(expected);
    // Whatever the answer, it is never sent again by itself.
    expect(asked).toHaveLength(1);
  });
});

describe('making a member an admin', () => {
  it('asks the server once, with the token it is given', async () => {
    const { appData, asked, call } = appDataThat(ok(true));
    await expect(makeAdmin(appData, CRAWL, BOR)).resolves.toBe('made');
    expect(asked).toEqual([{ call: 'makeAdmin', token: 't1', crawlId: CRAWL, personId: BOR }]);
    expect(call.mock.calls[0]).toHaveLength(1);
  });

  it.each<[CallOutcome<unknown>, string]>([
    [ok(true), 'made'],
    [ok(false), 'made-unseen'],
    [refusedWith(409, 'member_gone'), 'gone'],
    [refusedWith(403, 'not_admin'), 'not-admin'],
    [refusedWith(403, 'target_is_admin'), 'failed'],
    ...COMMON,
  ])('%j is %s', async (outcome, expected) => {
    const { appData, asked } = appDataThat(outcome);
    await expect(makeAdmin(appData, CRAWL, BOR)).resolves.toBe(expected);
    expect(asked).toHaveLength(1);
  });
});

describe('stopping being an admin', () => {
  it('asks the server once, with the token it is given', async () => {
    const { appData, asked, call } = appDataThat(ok(true));
    await expect(stepDown(appData, CRAWL)).resolves.toBe('stepped-down');
    expect(asked).toEqual([{ call: 'stepDown', token: 't1', crawlId: CRAWL }]);
    expect(call.mock.calls[0]).toHaveLength(1);
  });

  it.each<[CallOutcome<unknown>, string]>([
    [ok(true), 'stepped-down'],
    [ok(false), 'stepped-down-unseen'],
    [refusedWith(409, 'only_admin'), 'only-admin'],
    // The server never refuses a step down with this: someone who is no admin is answered 200.
    [refusedWith(403, 'not_admin'), 'failed'],
    ...COMMON,
  ])('%j is %s', async (outcome, expected) => {
    const { appData, asked } = appDataThat(outcome);
    await expect(stepDown(appData, CRAWL)).resolves.toBe(expected);
    expect(asked).toHaveLength(1);
  });
});
