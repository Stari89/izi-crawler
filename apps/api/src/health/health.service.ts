import type { HealthResponse } from '@izi-crawler/shared';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';
import { runCheck } from './check-timeout.js';
import { DATABASE_CHECK, STORAGE_CHECK, type HealthCheck } from './health-check.js';

@Injectable()
export class HealthService {
  constructor(
    @Inject(DATABASE_CHECK) private readonly database: HealthCheck,
    @Inject(STORAGE_CHECK) private readonly storage: HealthCheck,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
  ) {}

  async get(): Promise<HealthResponse> {
    // runCheck here is a backstop: it also bounds a check that ignores its own timeout.
    const [database, storage] = await Promise.all([
      this.run(this.database),
      this.run(this.storage),
    ]);
    return {
      status: database === 'up' && storage === 'up' ? 'ok' : 'degraded',
      version: this.config.get('APP_VERSION', { infer: true }),
      checks: { database, storage },
    };
  }

  private async run(check: HealthCheck) {
    const result = await runCheck(async () => {
      if ((await check.check()) !== 'up') throw new Error('down');
    });
    return result;
  }
}
