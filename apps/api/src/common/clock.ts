import { Injectable } from '@nestjs/common';

/** The one place in the API that reads the time, so tests can replace it. */
@Injectable()
export class Clock {
  now(): Date {
    return new Date();
  }
}
