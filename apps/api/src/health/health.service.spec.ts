import type { HealthCheckStatus } from '@izi-crawler/shared';
import { Logger } from '@nestjs/common';
import type { CheckOutcome } from './check-timeout.js';
import { HealthService } from './health.service.js';

const fake = (result: HealthCheckStatus | Promise<HealthCheckStatus>) => ({
  check: async () => ({ status: await result }),
});

const env = { get: () => 'test' } as never;

describe('HealthService', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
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
    const hang = { check: () => new Promise<CheckOutcome>(() => {}) };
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

  describe('logging', () => {
    it('logs nothing when both checks are up', async () => {
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
      await new HealthService(fake('up'), fake('up'), env).get();
      expect(warn).not.toHaveBeenCalled();
    });

    it('logs the check and reason when a check reports down with one', async () => {
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
      const down = { check: async () => ({ status: 'down' as const, reason: 'no such bucket' }) };
      await new HealthService(fake('up'), down, env).get();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toContain('storage');
      expect(warn.mock.calls[0]?.[0]).toContain('no such bucket');
    });

    it('logs the error message when a check throws', async () => {
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
      const boom = { check: () => Promise.reject(new Error('connection refused')) };
      await new HealthService(fake('up'), boom, env).get();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toContain('storage');
      expect(warn.mock.calls[0]?.[0]).toContain('connection refused');
    });

    it('logs timeout when a check never resolves', async () => {
      vi.useFakeTimers();
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
      const hang = { check: () => new Promise<never>(() => {}) };
      const pending = new HealthService(fake('up'), hang, env).get();
      await vi.advanceTimersByTimeAsync(2500);
      await pending;
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toContain('storage');
      expect(warn.mock.calls[0]?.[0]).toContain('timeout');
    });
  });
});
