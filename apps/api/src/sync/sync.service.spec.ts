import type { DataSource } from 'typeorm';
import { z } from 'zod';
import { Clock } from '../common/clock.js';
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
        ),
    ).not.toThrow();
  });
});
