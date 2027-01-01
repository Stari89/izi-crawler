import { Logger } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import { describeError } from './api-exception.filter.js';

/** How many times `retryTransaction` runs its work at most. */
export const TRANSACTION_TRIES = 3;

const DEADLOCK_DETECTED = '40P01';
const UNIQUE_VIOLATION = '23505';

/**
 * The unique indexes on a value the server picks at random: a violation means two transactions
 * picked the same one at the same moment, and the loser picks another on its next try. Named one
 * by one: any other unique violation is an error of its own.
 */
const PICKED_AT_RANDOM = ['crawls_invite_code'];

const logger = new Logger('retryTransaction');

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

/** Two transactions picked one random value (an invite code): the unique index refused this one. */
export function isRandomClash(error: unknown): boolean {
  type Coded = { code?: unknown; constraint?: unknown };
  const outer = ((error as Coded | null) ?? {}) as Coded & { driverError?: Coded | null };
  return [outer, outer.driverError ?? {}].some(
    (one) =>
      one.code === UNIQUE_VIOLATION &&
      typeof one.constraint === 'string' &&
      PICKED_AT_RANDOM.includes(one.constraint),
  );
}

/**
 * Runs `work` in a transaction, and again in a new one when the database reported a deadlock,
 * when two transactions picked one invite code (`isRandomClash`: a failed statement ends its
 * transaction, so nothing can be picked again inside it), or when the work threw `TryAgain`: at
 * most `TRANSACTION_TRIES` times, then it throws what `exhausted`
 * makes from the last try's error (its cause, for the log). Any other error is thrown as it is, at
 * once. A try that failed was rolled back whole, so the work must keep everything it does inside
 * `tx`. The tries follow one another with no pause: a deadlock has cost a second already.
 *
 * The lock order (persons in ascending ID, then crawls in ascending ID) should make a deadlock
 * impossible; this is the net for the day some code gets the order wrong. So that the day shows,
 * every deadlock is logged as a warning, also when the next try succeeds.
 */
export async function retryTransaction<T>(
  ds: DataSource,
  work: (tx: EntityManager) => Promise<T>,
  exhausted: (cause: unknown) => Error,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await ds.transaction(work);
    } catch (error) {
      const deadlock = isDeadlock(error);
      if (!(error instanceof TryAgain) && !deadlock && !isRandomClash(error)) throw error;
      if (deadlock) {
        logger.warn(
          `A transaction lost a deadlock (try ${attempt} of ${TRANSACTION_TRIES}): ${describeError(error)}`,
        );
      }
      if (attempt >= TRANSACTION_TRIES) throw exhausted(error);
    }
  }
}
