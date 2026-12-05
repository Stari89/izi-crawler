import { Inject, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { runCheck } from './check-timeout.js';
import type { HealthCheck } from './health-check.js';

@Injectable()
export class DatabaseCheck implements HealthCheck {
  constructor(@Inject(DataSource) private readonly dataSource: DataSource) {}

  check() {
    return runCheck(() => this.dataSource.query('SELECT 1'));
  }
}
