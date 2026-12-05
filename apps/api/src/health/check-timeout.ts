import type { HealthCheckStatus } from '@izi-crawler/shared';

export const CHECK_TIMEOUT_MS = 2000;

/**
 * Runs a probe and maps the outcome to a status: 'up' if it resolves in time,
 * 'down' on any error or after the timeout. The timer is always cleared once
 * the probe settles, and the signal is aborted on timeout.
 */
export async function runCheck(
  probe: (signal: AbortSignal) => Promise<unknown>,
  timeoutMs = CHECK_TIMEOUT_MS,
): Promise<HealthCheckStatus> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<'down'>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve('down');
    }, timeoutMs);
  });
  const run = (async (): Promise<HealthCheckStatus> => {
    try {
      await probe(controller.signal);
      return 'up';
    } catch {
      return 'down';
    }
  })();
  try {
    return await Promise.race([run, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
