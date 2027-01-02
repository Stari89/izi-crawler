import {
  answerJoinResponseSchema,
  apiErrorSchema,
  askToJoinResponseSchema,
  challengeResponseSchema,
  changeVenueResponseSchema,
  crawlSettingsResponseSchema,
  endCrawlResponseSchema,
  leaveCrawlResponseSchema,
  lookUpInviteResponseSchema,
  makeAdminResponseSchema,
  receivedPullResponseSchema,
  receivedPushResponseSchema,
  registerDeviceResponseSchema,
  removeMemberResponseSchema,
  stepDownResponseSchema,
  tokenResponseSchema,
  undoCheckInResponseSchema,
} from '@izi-crawler/shared';
import { ApiResponseError, ApiUnreachableError, type SyncApi } from './api';

const GATEWAY_STATUSES = [502, 503, 504];

interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function createHttpApi(
  baseUrl: string,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): SyncApi {
  const { fetchImpl = fetch, timeoutMs = 10_000 } = opts;
  const root = baseUrl.replace(/\/+$/, '');

  let isClosed = false;
  const inFlight = new Set<() => void>();

  // A null schema is for an answer with no body.
  async function send<T>(
    method: 'POST' | 'DELETE',
    path: string,
    body: unknown,
    schema: Schema<T> | null,
    accessToken?: string,
  ): Promise<T> {
    if (isClosed) throw new ApiUnreachableError(`${method} ${path} was not sent: closed`);
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let endNow!: () => void;
    const closed = new Promise<never>((_resolve, reject) => {
      endNow = () => {
        controller.abort();
        reject(new ApiUnreachableError(`${method} ${path} was ended: closed`));
      };
    });
    inFlight.add(endNow);

    // Race against a timer as well, so a fetch that ignores the abort signal still settles.
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new ApiUnreachableError(`${method} ${path} timed out after ${timeoutMs} ms`));
      }, timeoutMs);
    });

    const request = async (): Promise<T> => {
      const headers: Record<string, string> = {};
      if (body !== undefined) headers['content-type'] = 'application/json';
      if (accessToken !== undefined) headers.authorization = `Bearer ${accessToken}`;
      const response = await fetchImpl(`${root}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      const { status, ok } = response;
      if (GATEWAY_STATUSES.includes(status)) {
        throw new ApiUnreachableError(`${method} ${path} was answered ${status}`);
      }
      if (!ok) {
        // The API has answered, also when the body of its answer is lost.
        const text = await response.text().catch(() => '');
        const error = apiErrorSchema.safeParse(parseJson(text));
        throw new ApiResponseError(status, error.success ? error.data.code : null);
      }
      if (schema === null) return undefined as T;
      const answer = schema.safeParse(parseJson(await response.text()));
      if (!answer.success) throw new ApiResponseError(status, null);
      return answer.data;
    };

    try {
      return await Promise.race([request(), timeout, closed]);
    } catch (error) {
      if (error instanceof ApiResponseError || error instanceof ApiUnreachableError) throw error;
      // The thrown message is left out: it can quote the request's headers, and so the token.
      throw new ApiUnreachableError(`${method} ${path} failed`);
    } finally {
      clearTimeout(timer);
      inFlight.delete(endNow);
    }
  }

  const post = <T>(path: string, body: unknown, schema: Schema<T>, accessToken?: string) =>
    send('POST', path, body, schema, accessToken);

  return {
    deleteMe: (accessToken) => send<void>('DELETE', '/me', undefined, null, accessToken),
    endCrawl: (accessToken, crawlId) =>
      post(
        `/crawls/${encodeURIComponent(crawlId)}/end`,
        undefined,
        endCrawlResponseSchema,
        accessToken,
      ),
    leaveCrawl: (accessToken, crawlId) =>
      post(
        `/crawls/${encodeURIComponent(crawlId)}/leave`,
        undefined,
        leaveCrawlResponseSchema,
        accessToken,
      ),
    changeCrawlSettings: (accessToken, crawlId, body) =>
      post(
        `/crawls/${encodeURIComponent(crawlId)}/settings`,
        body,
        crawlSettingsResponseSchema,
        accessToken,
      ),
    lookUpInvite: (accessToken, body) =>
      post('/invites/lookup', body, lookUpInviteResponseSchema, accessToken),
    askToJoin: (accessToken, body) =>
      post('/join-requests', body, askToJoinResponseSchema, accessToken),
    cancelJoinRequest: (accessToken, requestId) =>
      send<void>(
        'DELETE',
        `/join-requests/${encodeURIComponent(requestId)}`,
        undefined,
        null,
        accessToken,
      ),
    answerJoinRequest: (accessToken, crawlId, requestId, body) =>
      post(
        `/crawls/${encodeURIComponent(crawlId)}/join-requests/${encodeURIComponent(requestId)}/answer`,
        body,
        answerJoinResponseSchema,
        accessToken,
      ),
    removeMember: (accessToken, crawlId, personId) =>
      post(
        `/crawls/${encodeURIComponent(crawlId)}/members/${encodeURIComponent(personId)}/remove`,
        undefined,
        removeMemberResponseSchema,
        accessToken,
      ),
    makeAdmin: (accessToken, crawlId, personId) =>
      post(
        `/crawls/${encodeURIComponent(crawlId)}/members/${encodeURIComponent(personId)}/make-admin`,
        undefined,
        makeAdminResponseSchema,
        accessToken,
      ),
    stepDown: (accessToken, crawlId) =>
      post(
        `/crawls/${encodeURIComponent(crawlId)}/step-down`,
        undefined,
        stepDownResponseSchema,
        accessToken,
      ),
    undoCheckIn: (accessToken, crawlId, checkInId) =>
      post(
        `/crawls/${encodeURIComponent(crawlId)}/check-ins/${encodeURIComponent(checkInId)}/undo`,
        undefined,
        undoCheckInResponseSchema,
        accessToken,
      ),
    changeVenue: (accessToken, crawlId, checkInId, body) =>
      post(
        `/crawls/${encodeURIComponent(crawlId)}/check-ins/${encodeURIComponent(checkInId)}/change-venue`,
        body,
        changeVenueResponseSchema,
        accessToken,
      ),
    registerDevice: (body) => post('/devices', body, registerDeviceResponseSchema),
    challenge: (body) => post('/auth/challenge', body, challengeResponseSchema),
    token: (body) => post('/auth/token', body, tokenResponseSchema),
    push: (accessToken, body) => post('/sync/push', body, receivedPushResponseSchema, accessToken),
    pull: (accessToken, body) => post('/sync/pull', body, receivedPullResponseSchema, accessToken),
    close() {
      isClosed = true;
      for (const endNow of [...inFlight]) endNow();
    },
  };
}
