import { Module } from '@nestjs/common';
import { DatabaseCheck } from './database.check.js';
import { DATABASE_CHECK, STORAGE_CHECK } from './health-check.js';
import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';
import { StorageCheck } from './storage.check.js';

@Module({
  controllers: [HealthController],
  providers: [
    HealthService,
    { provide: DATABASE_CHECK, useClass: DatabaseCheck },
    { provide: STORAGE_CHECK, useClass: StorageCheck },
  ],
})
export class HealthModule {}
