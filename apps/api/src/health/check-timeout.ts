import type { HealthCheckStatus } from '@izi-crawler/shared';

export const CHECK_TIMEOUT_MS = 2000;

export interface CheckOutcome {
  status: HealthCheckStatus;
  /** Why the check is down: the error message, or 'timeout'. Never sent to clients. */
  reason?: string;
}

/**
 * Runs a probe and maps the outcome to a status: 'up' if it resolves in time,
 * 'down' (with a reason) on any error or after the timeout. The timer is always
 * cleared once the probe settles, and the signal is aborted on timeout.
 */
export async function runCheck(
  probe: (signal: AbortSignal) => Promise<unknown>,
  timeoutMs = CHECK_TIMEOUT_MS,
): Promise<CheckOutcome> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<CheckOutcome>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ status: 'down', reason: 'timeout' });
    }, timeoutMs);
  });
  const run = (async (): Promise<CheckOutcome> => {
    try {
      await probe(controller.signal);
      return { status: 'up' };
    } catch (error) {
      return { status: 'down', reason: error instanceof Error ? error.message : String(error) };
    }
  })();
  try {
    return await Promise.race([run, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
