import type { HealthResponse } from '@izi-crawler/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';
import { runCheck } from './check-timeout.js';
import { DATABASE_CHECK, STORAGE_CHECK, type HealthCheck } from './health-check.js';

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    @Inject(DATABASE_CHECK) private readonly database: HealthCheck,
    @Inject(STORAGE_CHECK) private readonly storage: HealthCheck,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
  ) {}

  async get(): Promise<HealthResponse> {
    // runCheck here is a backstop: it also bounds a check that ignores its own timeout.
    const [database, storage] = await Promise.all([
      this.run('database', this.database),
      this.run('storage', this.storage),
    ]);
    return {
      status: database === 'up' && storage === 'up' ? 'ok' : 'degraded',
      version: this.config.get('APP_VERSION', { infer: true }),
      checks: { database, storage },
    };
  }

  private async run(name: string, check: HealthCheck) {
    const { status, reason } = await runCheck(async () => {
      const outcome = await check.check();
      if (outcome.status !== 'up') throw new Error(outcome.reason ?? 'unknown');
    });
    if (status !== 'up') this.logger.warn(`Health check "${name}" is down: ${reason}`);
    return status;
  }
}
