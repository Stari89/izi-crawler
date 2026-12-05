export type HealthCheckStatus = 'up' | 'down';

export interface HealthResponse {
  status: 'ok' | 'degraded';
  version: string;
  checks: {
    database: HealthCheckStatus;
    storage: HealthCheckStatus;
  };
}
