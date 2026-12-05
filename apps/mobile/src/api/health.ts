import type { HealthResponse } from '@izi-crawler/shared';

export type HealthResult =
  { kind: 'ok' | 'degraded'; body: HealthResponse } | { kind: 'unreachable'; error: string };

export async function fetchHealth(
  baseUrl: string,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<HealthResult> {
  const { fetchImpl = fetch, timeoutMs = 5000 } = opts;
  const url = `${baseUrl.replace(/\/+$/, '')}/health`;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  // Race against a timer as well, so a fetch that ignores the abort signal still settles.
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`Timed out after ${timeoutMs} ms`));
    }, timeoutMs);
  });

  try {
    const request = (async (): Promise<HealthResult> => {
      const response = await fetchImpl(url, { signal: controller.signal });
      const body = (await response.json()) as HealthResponse;
      return { kind: body.status === 'ok' ? 'ok' : 'degraded', body };
    })();
    return await Promise.race([request, timeout]);
  } catch (error) {
    return { kind: 'unreachable', error: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}
