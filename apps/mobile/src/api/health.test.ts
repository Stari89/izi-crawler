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

  it('returns unreachable when fetch never resolves, within the timeout', async () => {
    const fetchImpl = jest.fn(
      (_url: unknown, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    ) as unknown as typeof fetch;
    const started = Date.now();
    const result = await fetchHealth('http://api', { fetchImpl, timeoutMs: 50 });
    expect(result.kind).toBe('unreachable');
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('returns unreachable when fetch ignores the abort signal', async () => {
    const fetchImpl = jest.fn(() => new Promise(() => {})) as unknown as typeof fetch;
    const started = Date.now();
    const result = await fetchHealth('http://api', { fetchImpl, timeoutMs: 50 });
    expect(result.kind).toBe('unreachable');
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('calls ${baseUrl}/health without a double slash', async () => {
    const fetchImpl = respond(200, okBody);
    await fetchHealth('http://api/', { fetchImpl });
    await fetchHealth('http://api', { fetchImpl });
    const calls = (fetchImpl as unknown as jest.Mock).mock.calls;
    expect(calls[0][0]).toBe('http://api/health');
    expect(calls[1][0]).toBe('http://api/health');
  });
});
