import type { HealthResponse } from '@izi-crawler/shared';

export type HealthResult =
  { kind: 'ok' | 'degraded'; body: HealthResponse } | { kind: 'unreachable'; error: string };

function isHealthResponse(value: unknown): value is HealthResponse {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (v.status !== 'ok' && v.status !== 'degraded') return false;
  if (typeof v.version !== 'string') return false;
  if (typeof v.checks !== 'object' || v.checks === null) return false;
  const checks = v.checks as Record<string, unknown>;
  const valid = (c: unknown) => c === 'up' || c === 'down';
  return valid(checks.database) && valid(checks.storage);
}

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
      const unexpected: HealthResult = {
        kind: 'unreachable',
        error: `Unexpected response (HTTP ${response.status})`,
      };
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        return unexpected;
      }
      if (!isHealthResponse(body)) return unexpected;
      if (response.status === 200 && body.status === 'ok') return { kind: 'ok', body };
      if (response.status === 503 && body.status === 'degraded') return { kind: 'degraded', body };
      return unexpected;
    })();
    return await Promise.race([request, timeout]);
  } catch (error) {
    return { kind: 'unreachable', error: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}
