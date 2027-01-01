import { Global, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ApiExceptionFilter } from './api-exception.filter.js';
import { Clock } from './clock.js';
import { PersonEvents } from './person-events.js';

@Global()
@Module({
  providers: [Clock, PersonEvents, { provide: APP_FILTER, useClass: ApiExceptionFilter }],
  exports: [Clock, PersonEvents],
})
export class CommonModule {}
