import type { HealthCheckStatus } from '@izi-crawler/shared';

export interface HealthCheck {
  check(): Promise<HealthCheckStatus>;
}

export const DATABASE_CHECK = Symbol('DATABASE_CHECK');
export const STORAGE_CHECK = Symbol('STORAGE_CHECK');
