import { Logger } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { Clock } from '../common/clock.js';
import { PersonEvents } from '../common/person-events.js';
import type { FeedService } from '../feeds/feed.service.js';
import { IdentityService } from './identity.service.js';

describe('IdentityService.deleteMe', () => {
  it('answers 503 try_again, never 409, when every try ends in a deadlock', async () => {
    // Each lost deadlock is logged as a warning: kept out of the test run's output.
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const deadlock = Object.assign(new Error('deadlock detected'), { code: '40P01' });
    const transaction = vi.fn(() => Promise.reject(deadlock));
    const service = new IdentityService(
      { transaction } as unknown as DataSource,
      new Clock(),
      {} as FeedService,
      new PersonEvents(),
    );
    await expect(
      service.deleteMe({ personId: 'person', deviceId: 'device' }),
    ).rejects.toMatchObject({
      status: 503,
      response: { statusCode: 503, code: 'try_again' },
      cause: deadlock,
    });
    expect(transaction).toHaveBeenCalledTimes(3);
    expect(warn).toHaveBeenCalledTimes(3);
    warn.mockRestore();
  });
});
