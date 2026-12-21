import { Global, Module } from '@nestjs/common';
import { Clock } from './clock.js';
import { PersonEvents } from './person-events.js';

@Global()
@Module({ providers: [Clock, PersonEvents], exports: [Clock, PersonEvents] })
export class CommonModule {}
