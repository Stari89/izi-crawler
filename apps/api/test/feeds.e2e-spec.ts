import { randomUUID } from 'node:crypto';
import { FEED_PAGE_SIZE } from '@izi-crawler/shared';
import type { DataSource } from 'typeorm';
import { Clock } from '../src/common/clock.js';
import { FeedService } from '../src/feeds/feed.service.js';
import { clearData, openTestDataSource } from './support/test-database.js';

const NOW = new Date('2026-12-21T10:00:00.000Z');

describe('FeedService', () => {
  let ds: DataSource;
  let feeds: FeedService;

  beforeAll(async () => {
    ds = await openTestDataSource();
    await ds.runMigrations();
    const clock = new Clock();
    clock.now = () => NOW;
    feeds = new FeedService(clock);
  });
  afterAll(async () => {
    await ds.destroy();
  });
  beforeEach(() => clearData(ds));

  async function person(): Promise<string> {
    const id = randomUUID();
    await ds.query('INSERT INTO persons (id, created_at) VALUES ($1, $2)', [id, NOW]);
    return id;
  }
  async function crawl(): Promise<string> {
    const id = randomUUID();
    await ds.query('INSERT INTO crawls (id, started_at, created_at) VALUES ($1, $2, $2)', [
      id,
      NOW,
    ]);
    return id;
  }
  const change = (record: object | null = { n: 1 }) => ({
    kind: 'stop',
    id: randomUUID(),
    record,
  });

  it('a feed numbers its changes 1, 2, 3 and two feeds count apart', async () => {
    const a = await person();
    const b = await person();
    const c = await crawl();
    const seqs = await ds.transaction(async (tx) => [
      await feeds.appendToPerson(tx, a, change()),
      await feeds.appendToPerson(tx, a, change()),
      await feeds.appendToPerson(tx, b, change()),
      await feeds.appendToPerson(tx, a, change()),
      await feeds.appendToCrawl(tx, c, change()),
      await feeds.appendToCrawl(tx, c, change()),
    ]);
    expect(seqs).toEqual([1, 2, 1, 3, 1, 2]);
    const [row] = await ds.query('SELECT created_at FROM crawl_changes WHERE seq = 1');
    expect(row.created_at).toEqual(NOW);
  });

  it('ten appends to one feed at the same moment get ten different numbers with no gap', async () => {
    const a = await person();
    await Promise.all(
      Array.from({ length: 10 }, () =>
        ds.transaction((tx) => feeds.appendToPerson(tx, a, change())),
      ),
    );
    const rows = await ds.query(
      'SELECT seq FROM person_changes WHERE person_id = $1 ORDER BY seq',
      [a],
    );
    expect(rows.map((r: { seq: string }) => Number(r.seq))).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
  });

  it('an append in a transaction that rolls back leaves no number used', async () => {
    const a = await person();
    await expect(
      ds.transaction(async (tx) => {
        await feeds.appendToPerson(tx, a, change());
        throw new Error('roll back');
      }),
    ).rejects.toThrow('roll back');
    expect(await ds.transaction((tx) => feeds.appendToPerson(tx, a, change()))).toBe(1);
  });

  it('an append to an unknown feed is an error', async () => {
    await expect(
      ds.transaction((tx) => feeds.appendToCrawl(tx, randomUUID(), change())),
    ).rejects.toThrow();
  });

  it('reading after a position returns only the later changes, in order', async () => {
    const a = await person();
    await ds.transaction(async (tx) => {
      for (let i = 0; i < 5; i++) await feeds.appendToPerson(tx, a, change({ i }));
    });
    const page = await ds.transaction((tx) => feeds.readPerson(tx, a, 2));
    expect(page.changes.map((c) => c.seq)).toEqual([3, 4, 5]);
    expect(page.changes[0]!.record).toEqual({ i: 2 });
    expect(page).toMatchObject({ position: 5, more: false });
    const none = await ds.transaction((tx) => feeds.readPerson(tx, a, 5));
    expect(none).toEqual({ changes: [], position: 5, more: false });
  });

  it('reading returns at most 200 and says more', async () => {
    const c = await crawl();
    await ds.transaction(async (tx) => {
      for (let i = 0; i < FEED_PAGE_SIZE + 5; i++) await feeds.appendToCrawl(tx, c, change({ i }));
    });
    const first = await ds.transaction((tx) => feeds.readCrawl(tx, c, 0));
    expect(first.changes).toHaveLength(FEED_PAGE_SIZE);
    expect(first).toMatchObject({ position: FEED_PAGE_SIZE, more: true });
    const second = await ds.transaction((tx) => feeds.readCrawl(tx, c, first.position));
    expect(second.changes.map((x) => x.seq)).toEqual([201, 202, 203, 204, 205]);
    expect(second).toMatchObject({ position: 205, more: false });
  });

  it('a position past the end reads from the start', async () => {
    const a = await person();
    await ds.transaction(async (tx) => {
      await feeds.appendToPerson(tx, a, change());
      await feeds.appendToPerson(tx, a, change());
    });
    const page = await ds.transaction((tx) => feeds.readPerson(tx, a, 99));
    expect(page.changes.map((c) => c.seq)).toEqual([1, 2]);
    expect(page.position).toBe(2);
  });

  it('a gone change has a null record', async () => {
    const a = await person();
    await ds.transaction((tx) => feeds.appendToPerson(tx, a, change(null)));
    const page = await ds.transaction((tx) => feeds.readPerson(tx, a, 0));
    expect(page.changes[0]!.record).toBeNull();
  });
});
