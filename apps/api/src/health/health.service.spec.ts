import type { HealthCheckStatus } from '@izi-crawler/shared';
import { HealthService } from './health.service.js';

const fake = (result: HealthCheckStatus | Promise<HealthCheckStatus>) => ({
  check: () => Promise.resolve(result),
});

const env = { get: () => 'test' } as never;

describe('HealthService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports ok when both checks are up', async () => {
    const service = new HealthService(fake('up'), fake('up'), env);
    await expect(service.get()).resolves.toEqual({
      status: 'ok',
      version: 'test',
      checks: { database: 'up', storage: 'up' },
    });
  });

  it('reports degraded when storage is down', async () => {
    const service = new HealthService(fake('up'), fake('down'), env);
    const result = await service.get();
    expect(result.status).toBe('degraded');
    expect(result.checks.storage).toBe('down');
    expect(result.checks.database).toBe('up');
  });

  it('marks a check that never resolves as down within the timeout', async () => {
    vi.useFakeTimers();
    const hang = { check: () => new Promise<HealthCheckStatus>(() => {}) };
    const service = new HealthService(fake('up'), hang, env);
    const pending = service.get();
    await vi.advanceTimersByTimeAsync(2500);
    const result = await pending;
    expect(result.checks.storage).toBe('down');
    expect(result.status).toBe('degraded');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('marks a check that throws as down', async () => {
    const boom = { check: () => Promise.reject(new Error('x')) };
    const service = new HealthService(boom, fake('up'), env);
    expect((await service.get()).checks.database).toBe('down');
  });
});
