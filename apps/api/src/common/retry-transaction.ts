import type { DataSource, EntityManager } from 'typeorm';

/** How many times `retryTransaction` runs its work at most. */
export const TRANSACTION_TRIES = 3;

const DEADLOCK_DETECTED = '40P01';

/**
 * Thrown inside `retryTransaction`'s work to roll the transaction back and run it again: what the
 * work read before it took its locks was no longer true once it held them.
 */
export class TryAgain extends Error {
  constructor() {
    super('The transaction asked to be run again');
    this.name = 'TryAgain';
  }
}

/** The database ended this transaction to break a deadlock. */
export function isDeadlock(error: unknown): boolean {
  const code = (error as { code?: unknown; driverError?: { code?: unknown } } | null) ?? {};
  return code.code === DEADLOCK_DETECTED || code.driverError?.code === DEADLOCK_DETECTED;
}

/**
 * Runs `work` in a transaction, and again in a new one when the database reported a deadlock or
 * the work threw `TryAgain`: at most `TRANSACTION_TRIES` times, then it throws what `exhausted`
 * makes. Any other error is thrown as it is, at once. A try that failed was rolled back whole, so
 * the work must keep everything it does inside `tx`.
 *
 * The lock order (persons in ascending ID, then crawls in ascending ID) should make a deadlock
 * impossible; this is the net for the day some code gets the order wrong.
 */
export async function retryTransaction<T>(
  ds: DataSource,
  work: (tx: EntityManager) => Promise<T>,
  exhausted: () => Error,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await ds.transaction(work);
    } catch (error) {
      if (!(error instanceof TryAgain) && !isDeadlock(error)) throw error;
      if (attempt >= TRANSACTION_TRIES) throw exhausted();
    }
  }
}
