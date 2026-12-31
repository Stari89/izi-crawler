import {
  apiErrorSchema,
  challengeResponseSchema,
  receivedPullResponseSchema,
  receivedPushResponseSchema,
  registerDeviceResponseSchema,
  tokenResponseSchema,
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

  async function post<T>(
    path: string,
    body: unknown,
    schema: Schema<T>,
    accessToken?: string,
  ): Promise<T> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    // Race against a timer as well, so a fetch that ignores the abort signal still settles.
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new ApiUnreachableError(`POST ${path} timed out after ${timeoutMs} ms`));
      }, timeoutMs);
    });

    const request = async (): Promise<T> => {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (accessToken !== undefined) headers.authorization = `Bearer ${accessToken}`;
      const response = await fetchImpl(`${root}${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const { status, ok } = response;
      if (GATEWAY_STATUSES.includes(status)) {
        throw new ApiUnreachableError(`POST ${path} was answered ${status}`);
      }
      if (!ok) {
        // The API has answered, also when the body of its answer is lost.
        const text = await response.text().catch(() => '');
        const error = apiErrorSchema.safeParse(parseJson(text));
        throw new ApiResponseError(status, error.success ? error.data.code : null);
      }
      const answer = schema.safeParse(parseJson(await response.text()));
      if (!answer.success) throw new ApiResponseError(status, null);
      return answer.data;
    };

    try {
      return await Promise.race([request(), timeout]);
    } catch (error) {
      if (error instanceof ApiResponseError || error instanceof ApiUnreachableError) throw error;
      // The thrown message is left out: it can quote the request's headers, and so the token.
      throw new ApiUnreachableError(`POST ${path} failed`);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    registerDevice: (body) => post('/devices', body, registerDeviceResponseSchema),
    challenge: (body) => post('/auth/challenge', body, challengeResponseSchema),
    token: (body) => post('/auth/token', body, tokenResponseSchema),
    push: (accessToken, body) => post('/sync/push', body, receivedPushResponseSchema, accessToken),
    pull: (accessToken, body) => post('/sync/pull', body, receivedPullResponseSchema, accessToken),
  };
}
