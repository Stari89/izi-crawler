import type { CheckOutcome } from './check-timeout.js';

export interface HealthCheck {
  check(): Promise<CheckOutcome>;
}

export const DATABASE_CHECK = Symbol('DATABASE_CHECK');
export const STORAGE_CHECK = Symbol('STORAGE_CHECK');
