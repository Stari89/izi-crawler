import type {
  ChallengeRequest,
  PullRequest,
  PushRequest,
  RegisterDeviceRequest,
  TokenRequest,
} from '@izi-crawler/shared';
import { newId } from '../ids';
import { ApiResponseError, ApiUnreachableError, type SyncApi } from './api';
import { createHttpApi } from './http-api';

const deviceId = newId();
const personId = newId();
const challengeId = newId();

const registerBody: RegisterDeviceRequest = {
  deviceId,
  personId,
  publicKey: 'key',
  signature: 'sig',
};
const challengeBody: ChallengeRequest = { deviceId };
const tokenBody: TokenRequest = { challengeId, signature: 'sig' };
const pushBody: PushRequest = { sentAt: '2026-12-31T10:00:00.000Z', actions: [] };
const pullBody: PullRequest = { person: { after: 0 }, crawls: [] };

const answers = {
  register: { deviceId, personId },
  challenge: { challengeId, nonce: 'n'.repeat(43), expiresInSeconds: 60 },
  token: { accessToken: 't1', expiresInSeconds: 900 },
  push: { results: [] },
  pull: { person: { changes: [], position: 0, more: false }, crawls: [] },
};

function stub(status: number, body: unknown) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return jest.fn<Promise<Response>, [string, RequestInit]>(
    async () => new Response(text, { status }),
  );
}

function apiWith(fetchImpl: unknown, baseUrl = 'http://api'): SyncApi {
  return createHttpApi(baseUrl, { fetchImpl: fetchImpl as typeof fetch });
}

const failureOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => {
      throw new Error('Expected a rejection');
    },
    (error: unknown) => error,
  );

const calls: [string, string, unknown, unknown, (api: SyncApi) => Promise<unknown>][] = [
  [
    'registerDevice',
    '/devices',
    registerBody,
    answers.register,
    (a) => a.registerDevice(registerBody),
  ],
  [
    'challenge',
    '/auth/challenge',
    challengeBody,
    answers.challenge,
    (a) => a.challenge(challengeBody),
  ],
  ['token', '/auth/token', tokenBody, answers.token, (a) => a.token(tokenBody)],
  ['push', '/sync/push', pushBody, answers.push, (a) => a.push('t1', pushBody)],
  ['pull', '/sync/pull', pullBody, answers.pull, (a) => a.pull('t1', pullBody)],
];

describe('createHttpApi', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it.each(calls)('%s posts its body to %s', async (name, path, body, answer, call) => {
    const fetchImpl = stub(200, answer);

    await expect(call(apiWith(fetchImpl))).resolves.toEqual(answer);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(`http://api${path}`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual(body);
    const headers = init.headers as Record<string, string>;
    expect(headers['content-type']).toBe('application/json');
    expect(headers.authorization).toBe(
      name === 'push' || name === 'pull' ? 'Bearer t1' : undefined,
    );
  });

  it('takes a 201 from registering as success', async () => {
    const api = apiWith(stub(201, answers.register));
    await expect(api.registerDevice(registerBody)).resolves.toEqual(answers.register);
  });

  it.each([
    ['of the wrong shape', { results: 'none' }],
    ['not JSON', '<html>'],
  ])('rejects a 200 body %s with no code', async (_name, body) => {
    const error = await failureOf(apiWith(stub(200, body)).push('t1', pushBody));

    expect(error).toBeInstanceOf(ApiResponseError);
    expect(error).toMatchObject({ name: 'ApiResponseError', status: 200, code: null });
  });

  it('gives a change it cannot read as a skipped one, with its number', async () => {
    const known = { seq: 1, kind: 'crawl', id: newId(), gone: true };
    const unknown = { seq: 2, kind: 'photo', id: newId(), record: { size: 3 } };
    const broken = { seq: 3, kind: 'crawl', id: newId(), record: {} };
    const answer = (...changes: object[]) => {
      const page = { changes, position: 3, more: false };
      return { person: page, crawls: [{ crawlId: known.id, status: 'ok', ...page }] };
    };
    const api = apiWith(stub(200, answer(known, unknown, broken)));

    await expect(api.pull('t1', pullBody)).resolves.toEqual(
      answer(known, { seq: 2, skipped: true }, { seq: 3, skipped: true }),
    );
  });

  it('gives a refusal with a code it does not know as it came', async () => {
    const id = newId();
    const answer = {
      results: [
        { id, status: 'refused', code: 'too_late', reason: 'The crawl is over' },
        { id, status: 'refused', code: 'too_late' },
      ],
    };
    await expect(apiWith(stub(200, answer)).push('t1', pushBody)).resolves.toEqual(answer);
  });

  it('gives the code of an API error, and names it with the status', async () => {
    const body = { statusCode: 404, code: 'device_unknown', message: 'No such device' };

    const error = await failureOf(apiWith(stub(404, body)).challenge(challengeBody));

    expect(error).toBeInstanceOf(ApiResponseError);
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ status: 404, code: 'device_unknown' });
    expect((error as Error).message).toContain('404');
    expect((error as Error).message).toContain('device_unknown');
  });

  it.each([
    [400, 'malformed_request', 'The request could not be read'],
    [404, 'not_found', 'Nothing is at this address'],
    [413, 'body_too_large', 'The request body is too large'],
    [500, 'internal_error', 'Something went wrong on the server'],
  ])(
    "gives the code of the API's own answer to a %d of the framework: %s",
    async (status, code, message) => {
      const body = { statusCode: status, code, message };
      const error = await failureOf(apiWith(stub(status, body)).push('t1', pushBody));

      expect(error).toBeInstanceOf(ApiResponseError);
      expect(error).toMatchObject({ status, code });
    },
  );

  // An older API, or something between the device and the API.
  it.each([
    ['a 500 with no code', 500, { statusCode: 500, message: 'Internal server error' }],
    ['a 400 that is not JSON', 400, 'Bad Request'],
    ['a 413', 413, { statusCode: 413, message: 'request entity too large' }],
  ])('rejects %s with no code', async (_name, status, body) => {
    const error = await failureOf(apiWith(stub(status, body)).push('t1', pushBody));

    expect(error).toBeInstanceOf(ApiResponseError);
    expect(error).toMatchObject({ status, code: null });
    expect((error as Error).message).toContain(String(status));
  });

  it.each([502, 503, 504])('takes a %d as unreachable', async (status) => {
    const error = await failureOf(apiWith(stub(status, 'Bad gateway')).pull('t1', pullBody));

    expect(error).toBeInstanceOf(ApiUnreachableError);
    expect(error).toMatchObject({ name: 'ApiUnreachableError' });
  });

  it('takes a request that throws as unreachable, without repeating the token', async () => {
    const fetchImpl = jest.fn(async () => {
      throw new TypeError('Invalid header value: Bearer t1');
    });

    const error = await failureOf(apiWith(fetchImpl).push('t1', pushBody));

    expect(error).toBeInstanceOf(ApiUnreachableError);
    expect((error as Error).message).not.toContain('t1');
  });

  it('close() ends a call in flight at once, as unreachable, and aborts its request', async () => {
    let signal: AbortSignal | undefined;
    const fetchImpl = jest.fn(
      (_url: string, init: { signal?: AbortSignal }) =>
        new Promise<never>(() => {
          signal = init.signal;
        }),
    );
    const api = apiWith(fetchImpl as never);
    const failure = failureOf(api.push('t1', pushBody));
    await Promise.resolve();

    api.close!();

    expect(await failure).toBeInstanceOf(ApiUnreachableError);
    expect(signal?.aborted).toBe(true);
  });

  it('after close() no call is sent: each is unreachable', async () => {
    const fetchImpl = stub(200, {});
    const api = apiWith(fetchImpl);
    api.close!();

    expect(await failureOf(api.pull('t1', pullBody))).toBeInstanceOf(ApiUnreachableError);
    expect(await failureOf(api.deleteMe('t1'))).toBeInstanceOf(ApiUnreachableError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('takes a body that cannot be read as unreachable', async () => {
    const fetchImpl = jest.fn(async () => ({
      status: 200,
      ok: true,
      text: async () => {
        throw new TypeError('connection lost');
      },
    }));

    const error = await failureOf(apiWith(fetchImpl).push('t1', pushBody));

    expect(error).toBeInstanceOf(ApiUnreachableError);
  });

  it.each([400, 401, 500])(
    'takes a %d whose body cannot be read as an answer with no code',
    async (status) => {
      const fetchImpl = jest.fn(async () => ({
        status,
        ok: false,
        text: async () => {
          throw new TypeError('connection lost');
        },
      }));

      const error = await failureOf(apiWith(fetchImpl).push('t1', pushBody));

      expect(error).toBeInstanceOf(ApiResponseError);
      expect(error).toMatchObject({ status, code: null });
    },
  );

  it('gives up after 10 seconds on a request that never answers', async () => {
    jest.useFakeTimers();
    const fetchImpl = jest.fn<Promise<Response>, [string, RequestInit]>(
      () => new Promise(() => {}),
    );
    const settled = jest.fn();
    const failure = failureOf(apiWith(fetchImpl).push('t1', pushBody));
    void failure.then(settled);

    await jest.advanceTimersByTimeAsync(9_999);
    expect(settled).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);

    expect(await failure).toBeInstanceOf(ApiUnreachableError);
    expect(fetchImpl.mock.calls[0]![1].signal!.aborted).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('leaves no timer behind after an answer', async () => {
    jest.useFakeTimers();

    await apiWith(stub(200, answers.push)).push('t1', pushBody);

    expect(jest.getTimerCount()).toBe(0);
  });

  it('gives no double slash for a base URL with a trailing slash', async () => {
    const fetchImpl = stub(200, answers.push);

    await apiWith(fetchImpl, 'http://api//').push('t1', pushBody);

    expect(fetchImpl.mock.calls[0]![0]).toBe('http://api/sync/push');
  });

  it('deletes the person with a DELETE that has the token and no body', async () => {
    const fetchImpl = jest.fn<Promise<Response>, [string, RequestInit]>(
      async () => new Response(null, { status: 204 }),
    );
    const api = apiWith(fetchImpl, 'http://api.test');
    await expect(api.deleteMe('t1')).resolves.toBeUndefined();
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('http://api.test/me');
    expect(init.method).toBe('DELETE');
    expect(init.body).toBeUndefined();
    expect(init.headers).toEqual({ authorization: 'Bearer t1' });
  });

  it('a crawl ID cannot change the address the end goes to', async () => {
    const fetchImpl = jest.fn<Promise<Response>, [string, RequestInit]>(
      async () => new Response('{}', { status: 404 }),
    );
    const api = apiWith(fetchImpl, 'http://api.test');
    await expect(api.endCrawl('t1', '../me?x=1')).rejects.toBeInstanceOf(ApiResponseError);
    expect(fetchImpl.mock.calls[0]![0]).toBe('http://api.test/crawls/..%2Fme%3Fx%3D1/end');
  });

  it('ends a crawl with a POST to its address that has the token and no body', async () => {
    const crawl = {
      id: newId(),
      name: null,
      startedAt: '2026-12-31T18:00:00.000Z',
      endedAt: '2026-12-31T23:00:00.000Z',
    };
    const fetchImpl = jest.fn<Promise<Response>, [string, RequestInit]>(
      async () => new Response(JSON.stringify({ crawl, later: 'field' }), { status: 200 }),
    );
    const api = apiWith(fetchImpl, 'http://api.test');
    await expect(api.endCrawl('t1', crawl.id)).resolves.toEqual({ crawl });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(`http://api.test/crawls/${crawl.id}/end`);
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
    expect(init.headers).toEqual({ authorization: 'Bearer t1' });
  });

  it("gives the code of the API's refusal to end a crawl", async () => {
    const refused = apiWith(stub(403, { statusCode: 403, code: 'not_admin', message: 'no' }));
    await expect(refused.endCrawl('t1', newId())).rejects.toMatchObject({
      status: 403,
      code: 'not_admin',
    });
    const unreadable = apiWith(stub(200, { crawl: {} }));
    await expect(unreadable.endCrawl('t1', newId())).rejects.toMatchObject({
      status: 200,
      code: null,
    });
  });

  it('leaves a crawl with a POST to its address that has the token and no body', async () => {
    const crawl = {
      id: newId(),
      name: null,
      startedAt: '2026-12-31T18:00:00.000Z',
      endedAt: null,
      leftAt: '2026-12-31T21:00:00.000Z',
    };
    const fetchImpl = jest.fn<Promise<Response>, [string, RequestInit]>(
      async () => new Response(JSON.stringify({ crawl }), { status: 200 }),
    );
    const api = apiWith(fetchImpl, 'http://api.test');
    await expect(api.leaveCrawl('t1', crawl.id)).resolves.toEqual({ crawl });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(`http://api.test/crawls/${crawl.id}/leave`);
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
    expect(init.headers).toEqual({ authorization: 'Bearer t1' });

    await api.leaveCrawl('t1', '../me?x=1');
    expect(fetchImpl.mock.calls[1]![0]).toBe('http://api.test/crawls/..%2Fme%3Fx%3D1/leave');
    const refused = apiWith(stub(409, { statusCode: 409, code: 'crawl_ended', message: 'no' }));
    await expect(refused.leaveCrawl('t1', newId())).rejects.toMatchObject({
      status: 409,
      code: 'crawl_ended',
    });
  });

  it("changes a crawl's settings with a POST to its address that has the token and the body", async () => {
    const fetchImpl = jest.fn<Promise<Response>, [string, RequestInit]>(
      async () => new Response('{}', { status: 200 }),
    );
    const api = apiWith(fetchImpl, 'http://api.test');
    const crawlId = newId();
    await expect(
      api.changeCrawlSettings('t1', crawlId, { name: null, letsIn: 'members' }),
    ).resolves.toEqual({});
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(`http://api.test/crawls/${crawlId}/settings`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ name: null, letsIn: 'members' });
    expect(init.headers).toEqual({
      'content-type': 'application/json',
      authorization: 'Bearer t1',
    });

    await api.changeCrawlSettings('t1', '../me?x=1', {}).catch(() => undefined);
    expect(fetchImpl.mock.calls[1]![0]).toBe('http://api.test/crawls/..%2Fme%3Fx%3D1/settings');
  });

  it.each([
    [403, 'not_admin'],
    [404, 'crawl_not_found'],
    [409, 'crawl_ended'],
    [409, 'try_again'],
    [400, 'invalid_request'],
    [400, 'malformed_request'],
    [404, 'not_found'],
    [413, 'body_too_large'],
    [429, 'too_many_tries'],
    [500, 'internal_error'],
  ])("gives the API's refusal to change the settings: %i %s", async (status, code) => {
    const refused = apiWith(stub(status, { statusCode: status, code, message: 'no' }));
    await expect(refused.changeCrawlSettings('t1', newId(), {})).rejects.toMatchObject({
      name: 'ApiResponseError',
      status,
      code,
    });
  });

  it('looks an invite up with a POST that has the token and the code', async () => {
    const crawl = {
      name: null,
      startedAt: '2026-12-31T18:00:00.000Z',
      startedByName: 'Ana',
      memberCount: 2,
    };
    const fetchImpl = jest.fn<Promise<Response>, [string, RequestInit]>(
      async () => new Response(JSON.stringify({ crawl }), { status: 200 }),
    );
    const api = apiWith(fetchImpl, 'http://api.test');
    await expect(api.lookUpInvite('t1', { code: 'K7P2QX' })).resolves.toEqual({ crawl });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('http://api.test/invites/lookup');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ code: 'K7P2QX' });
    expect(init.headers).toEqual({
      'content-type': 'application/json',
      authorization: 'Bearer t1',
    });
  });

  it('asks to join with a POST that has the token, the request ID and the code', async () => {
    const requestId = newId();
    const request = {
      id: requestId,
      crawlId: newId(),
      code: 'K7P2QX',
      crawlName: 'Stag',
      crawlStartedAt: '2026-12-31T18:00:00.000Z',
      startedByName: null,
      memberCount: 1,
      answeredBy: 'admins',
      status: 'waiting',
      askedAt: '2026-12-31T19:00:00.000Z',
    };
    const fetchImpl = jest.fn<Promise<Response>, [string, RequestInit]>(
      async () => new Response(JSON.stringify({ request }), { status: 200 }),
    );
    const api = apiWith(fetchImpl, 'http://api.test');
    await expect(api.askToJoin('t1', { requestId, code: 'K7P2QX' })).resolves.toEqual({ request });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('http://api.test/join-requests');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ requestId, code: 'K7P2QX' });
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer t1');
  });

  it('cancels a request with a DELETE to its address that has the token and no body', async () => {
    const fetchImpl = jest.fn<Promise<Response>, [string, RequestInit]>(
      async () => new Response(null, { status: 204 }),
    );
    const api = apiWith(fetchImpl, 'http://api.test');
    const requestId = newId();
    await expect(api.cancelJoinRequest('t1', requestId)).resolves.toBeUndefined();
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(`http://api.test/join-requests/${requestId}`);
    expect(init.method).toBe('DELETE');
    expect(init.body).toBeUndefined();
    expect(init.headers).toEqual({ authorization: 'Bearer t1' });

    await api.cancelJoinRequest('t1', '../me?x=1');
    expect(fetchImpl.mock.calls[1]![0]).toBe('http://api.test/join-requests/..%2Fme%3Fx%3D1');
  });

  it('answers a request to join with a POST under the crawl, and gives the refusal', async () => {
    const fetchImpl = stub(200, {});
    const api = apiWith(fetchImpl, 'http://api.test');
    const [crawlId, requestId] = [newId(), newId()];
    await expect(
      api.answerJoinRequest('t1', crawlId, requestId, { answer: 'let-in' }),
    ).resolves.toEqual({});
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(`http://api.test/crawls/${crawlId}/join-requests/${requestId}/answer`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ answer: 'let-in' });
    expect(init.headers).toMatchObject({ authorization: 'Bearer t1' });

    await api.answerJoinRequest('t1', 'a/b', '../me?x=1', { answer: 'decline' });
    expect(fetchImpl.mock.calls[1]![0]).toBe(
      'http://api.test/crawls/a%2Fb/join-requests/..%2Fme%3Fx%3D1/answer',
    );

    for (const [status, code] of [
      [409, 'request_gone'],
      [409, 'crawl_ended'],
      [403, 'not_admin'],
      [404, 'crawl_not_found'],
    ] as const) {
      const refused = apiWith(stub(status, { statusCode: status, code, message: 'no' }));
      await expect(
        refused.answerJoinRequest('t1', crawlId, requestId, { answer: 'decline' }),
      ).rejects.toMatchObject({ name: 'ApiResponseError', status, code });
    }
  });

  it.each([
    ['removes a member', 'members/PERSON/remove', 'removeMember'],
    ['makes a member an admin', 'members/PERSON/make-admin', 'makeAdmin'],
  ] as const)(
    '%s with a POST under the crawl that has the token and no body',
    async (_name, path, call) => {
      const fetchImpl = stub(200, { later: 'field' });
      const api = apiWith(fetchImpl, 'http://api.test');
      const [crawlId, memberId] = [newId(), newId()];
      await expect(api[call]('t1', crawlId, memberId)).resolves.toEqual({});
      const [url, init] = fetchImpl.mock.calls[0]!;
      expect(url).toBe(`http://api.test/crawls/${crawlId}/${path.replace('PERSON', memberId)}`);
      expect(init.method).toBe('POST');
      expect(init.body).toBeUndefined();
      expect(init.headers).toEqual({ authorization: 'Bearer t1' });

      await api[call]('t1', 'a/b', '../me?x=1');
      expect(fetchImpl.mock.calls[1]![0]).toBe(
        `http://api.test/crawls/a%2Fb/${path.replace('PERSON', '..%2Fme%3Fx%3D1')}`,
      );

      for (const [status, code] of [
        [403, 'target_is_admin'],
        [403, 'not_admin'],
        [409, 'member_gone'],
        [409, 'crawl_ended'],
        [404, 'crawl_not_found'],
      ] as const) {
        const refused = apiWith(stub(status, { statusCode: status, code, message: 'no' }));
        await expect(refused[call]('t1', crawlId, memberId)).rejects.toMatchObject({
          name: 'ApiResponseError',
          status,
          code,
        });
      }
      const unreadable = apiWith(stub(200, 'done'));
      await expect(unreadable[call]('t1', crawlId, memberId)).rejects.toMatchObject({
        status: 200,
        code: null,
      });
    },
  );

  it('steps down with a POST under the crawl that has the token and no body', async () => {
    const fetchImpl = stub(200, {});
    const api = apiWith(fetchImpl, 'http://api.test');
    const crawlId = newId();
    await expect(api.stepDown('t1', crawlId)).resolves.toEqual({});
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(`http://api.test/crawls/${crawlId}/step-down`);
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
    expect(init.headers).toEqual({ authorization: 'Bearer t1' });

    await api.stepDown('t1', '../me?x=1');
    expect(fetchImpl.mock.calls[1]![0]).toBe('http://api.test/crawls/..%2Fme%3Fx%3D1/step-down');

    for (const [status, code] of [
      [409, 'only_admin'],
      [409, 'crawl_ended'],
      [404, 'crawl_not_found'],
    ] as const) {
      const refused = apiWith(stub(status, { statusCode: status, code, message: 'no' }));
      await expect(refused.stepDown('t1', crawlId)).rejects.toMatchObject({
        name: 'ApiResponseError',
        status,
        code,
      });
    }
  });

  it('undoes a check-in with a POST under the crawl that has the token and no body', async () => {
    const fetchImpl = stub(200, { later: 'field' });
    const api = apiWith(fetchImpl, 'http://api.test');
    const [crawlId, checkInId] = [newId(), newId()];
    await expect(api.undoCheckIn('t1', crawlId, checkInId)).resolves.toEqual({});
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(`http://api.test/crawls/${crawlId}/check-ins/${checkInId}/undo`);
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
    expect(init.headers).toEqual({ authorization: 'Bearer t1' });

    await api.undoCheckIn('t1', 'a/b', '../me?x=1');
    expect(fetchImpl.mock.calls[1]![0]).toBe(
      'http://api.test/crawls/a%2Fb/check-ins/..%2Fme%3Fx%3D1/undo',
    );

    for (const [status, code] of [
      [409, 'check_in_gone'],
      [403, 'not_yours'],
      [409, 'crawl_ended'],
      [404, 'crawl_not_found'],
      [409, 'try_again'],
    ] as const) {
      const refused = apiWith(stub(status, { statusCode: status, code, message: 'no' }));
      await expect(refused.undoCheckIn('t1', crawlId, checkInId)).rejects.toMatchObject({
        name: 'ApiResponseError',
        status,
        code,
      });
    }
    const unreadable = apiWith(stub(200, 'done'));
    await expect(unreadable.undoCheckIn('t1', crawlId, checkInId)).rejects.toMatchObject({
      status: 200,
      code: null,
    });
  });

  it('changes a venue with a POST under the crawl that has the token and the place as its body', async () => {
    const fetchImpl = stub(200, { later: 'field' });
    const api = apiWith(fetchImpl, 'http://api.test');
    const [crawlId, checkInId] = [newId(), newId()];
    const place = { id: newId(), name: 'Pri Zori', lat: null, lng: null, accuracyM: null };
    await expect(api.changeVenue('t1', crawlId, checkInId, { place })).resolves.toEqual({});
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(`http://api.test/crawls/${crawlId}/check-ins/${checkInId}/change-venue`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ place });
    expect(init.headers).toEqual({
      'content-type': 'application/json',
      authorization: 'Bearer t1',
    });

    await api.changeVenue('t1', 'a/b', '../me?x=1', { place });
    expect(fetchImpl.mock.calls[1]![0]).toBe(
      'http://api.test/crawls/a%2Fb/check-ins/..%2Fme%3Fx%3D1/change-venue',
    );

    for (const [status, code] of [
      [409, 'check_in_gone'],
      [409, 'too_many_changes'],
      [409, 'place_taken'],
      [403, 'not_yours'],
      [409, 'crawl_ended'],
      [404, 'crawl_not_found'],
      [400, 'invalid_request'],
    ] as const) {
      const refused = apiWith(stub(status, { statusCode: status, code, message: 'no' }));
      await expect(refused.changeVenue('t1', crawlId, checkInId, { place })).rejects.toMatchObject({
        name: 'ApiResponseError',
        status,
        code,
      });
    }
    const unreadable = apiWith(stub(200, 'done'));
    await expect(unreadable.changeVenue('t1', crawlId, checkInId, { place })).rejects.toMatchObject(
      { status: 200, code: null },
    );
  });

  it.each([
    [404, 'invite_not_found'],
    [429, 'too_many_tries'],
    [409, 'name_required'],
    [409, 'already_in_crawl'],
    [409, 'request_open'],
    [409, 'requests_full'],
    [409, 'try_again'],
  ])("gives the API's refusal of a look-up and of asking: %i %s", async (status, code) => {
    const refused = apiWith(stub(status, { statusCode: status, code, message: 'no' }));
    const expected = { name: 'ApiResponseError', status, code };
    await expect(refused.lookUpInvite('t1', { code: 'K7P2QX' })).rejects.toMatchObject(expected);
    await expect(
      refused.askToJoin('t1', { requestId: newId(), code: 'K7P2QX' }),
    ).rejects.toMatchObject(expected);
    await expect(refused.cancelJoinRequest('t1', newId())).rejects.toMatchObject(expected);
  });

  it("gives the code of the API's refusal to delete, and unreachable for a gateway", async () => {
    const refused = apiWith(stub(401, { statusCode: 401, code: 'token_invalid', message: 'no' }));
    await expect(refused.deleteMe('t1')).rejects.toMatchObject({
      status: 401,
      code: 'token_invalid',
    });
    const gateway = apiWith(stub(503, ''));
    await expect(gateway.deleteMe('t1')).rejects.toBeInstanceOf(ApiUnreachableError);
  });
});
