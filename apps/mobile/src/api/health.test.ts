import type { HealthResponse } from '@izi-crawler/shared';
import { fetchHealth } from './health';

const okBody: HealthResponse = {
  status: 'ok',
  version: '1.2.3',
  checks: { database: 'up', storage: 'up' },
};
const degradedBody: HealthResponse = {
  status: 'degraded',
  version: '1.2.3',
  checks: { database: 'down', storage: 'up' },
};

function respond(status: number, body: unknown): typeof fetch {
  return jest.fn(
    async () => new Response(JSON.stringify(body), { status }),
  ) as unknown as typeof fetch;
}

describe('fetchHealth', () => {
  it('returns ok for a 200 response', async () => {
    const result = await fetchHealth('http://api', { fetchImpl: respond(200, okBody) });
    expect(result).toEqual({ kind: 'ok', body: okBody });
  });

  it('returns degraded for a 503 response', async () => {
    const result = await fetchHealth('http://api', { fetchImpl: respond(503, degradedBody) });
    expect(result).toEqual({ kind: 'degraded', body: degradedBody });
  });

  it('returns unreachable when fetch rejects', async () => {
    const fetchImpl = jest.fn(async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;
    const result = await fetchHealth('http://api', { fetchImpl });
    expect(result).toEqual({ kind: 'unreachable', error: 'network down' });
  });

  // The two below run on Jest's clock, so they say exactly when the call settles and do not
  // depend on how fast the machine is.
  describe('with a fetch that does not answer', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    // Not settled one millisecond before the timeout, and settled at it.
    async function settlesAtTheTimeout(fetchImpl: typeof fetch) {
      let result: Awaited<ReturnType<typeof fetchHealth>> | undefined;
      const call = fetchHealth('http://api', { fetchImpl, timeoutMs: 50 }).then((one) => {
        result = one;
      });
      await jest.advanceTimersByTimeAsync(49);
      expect(result).toBeUndefined();
      await jest.advanceTimersByTimeAsync(1);
      await call;
      expect(jest.getTimerCount()).toBe(0);
      return result!;
    }

    it('returns unreachable at the timeout when fetch never resolves, and aborts the request', async () => {
      let signal: AbortSignal | null | undefined;
      const fetchImpl = jest.fn(
        (_url: unknown, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            signal = init?.signal;
            signal?.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      ) as unknown as typeof fetch;

      const result = await settlesAtTheTimeout(fetchImpl);

      expect(result.kind).toBe('unreachable');
      expect(signal?.aborted).toBe(true);
    });

    it('returns unreachable at the timeout when fetch ignores the abort signal', async () => {
      const fetchImpl = jest.fn(() => new Promise(() => {})) as unknown as typeof fetch;

      const result = await settlesAtTheTimeout(fetchImpl);

      expect(result).toEqual({ kind: 'unreachable', error: 'Timed out after 50 ms' });
    });
  });

  it('calls ${baseUrl}/health without a double slash', async () => {
    const fetchImpl = respond(200, okBody);
    await fetchHealth('http://api/', { fetchImpl });
    await fetchHealth('http://api', { fetchImpl });
    const calls = (fetchImpl as unknown as jest.Mock).mock.calls;
    expect(calls[0][0]).toBe('http://api/health');
    expect(calls[1][0]).toBe('http://api/health');
  });

  it.each([
    ['500 with a JSON body', 500, degradedBody],
    ['404 with a JSON body', 404, { message: 'Not Found' }],
    ['200 with a bad shape', 200, { status: 'ok', version: '1' }],
    ['503 with a non-degraded body', 503, okBody],
  ])('returns unreachable for %s', async (_name, status, body) => {
    const result = await fetchHealth('http://api', { fetchImpl: respond(status, body) });
    expect(result).toEqual({ kind: 'unreachable', error: `Unexpected response (HTTP ${status})` });
  });

  it('returns unreachable for a 200 with non-JSON', async () => {
    const fetchImpl = jest.fn(
      async () => new Response('<html>', { status: 200 }),
    ) as unknown as typeof fetch;
    const result = await fetchHealth('http://api', { fetchImpl });
    expect(result).toEqual({ kind: 'unreachable', error: 'Unexpected response (HTTP 200)' });
  });
});
