import { Logger } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { z } from 'zod';
import { Clock } from '../common/clock.js';
import type { CrawlLocks } from '../crawls/crawl-locks.js';
import type { FeedService } from '../feeds/feed.service.js';
import type { ActionHandler } from './action-handler.js';
import { SyncService } from './sync.service.js';

const handler = (type: string): ActionHandler<unknown> => ({
  type,
  schema: z.unknown(),
  handle: vi.fn(),
});

describe('SyncService', () => {
  it('throws when two handlers have the same type', () => {
    expect(
      () =>
        new SyncService(
          {} as DataSource,
          new Clock(),
          [handler('set-name'), handler('start-crawl'), handler('set-name')],
          {} as FeedService,
          {} as CrawlLocks,
        ),
    ).toThrow('Two action handlers for set-name');
  });

  it('takes handlers of different types', () => {
    expect(
      () =>
        new SyncService(
          {} as DataSource,
          new Clock(),
          [handler('a'), handler('b')],
          {} as FeedService,
          {} as CrawlLocks,
        ),
    ).not.toThrow();
  });

  it('answers 503 try_again, never 409, when every try of a push ends in a deadlock', async () => {
    // Each lost deadlock is logged as a warning: kept out of the test run's output.
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const deadlock = Object.assign(new Error('deadlock detected'), { code: '40P01' });
    const transaction = vi.fn(() => Promise.reject(deadlock));
    const sync = new SyncService(
      { transaction } as unknown as DataSource,
      new Clock(),
      [handler('set-name')],
      {} as FeedService,
      {} as CrawlLocks,
    );
    const pushed = sync.push(
      { personId: 'person', deviceId: 'device' },
      { sentAt: new Date().toISOString(), actions: [] },
    );
    await expect(pushed).rejects.toMatchObject({
      status: 503,
      response: { statusCode: 503, code: 'try_again' },
    });
    expect(transaction).toHaveBeenCalledTimes(3);
    expect(warn).toHaveBeenCalledTimes(3);
    warn.mockRestore();
  });
});
