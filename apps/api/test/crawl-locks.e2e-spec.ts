import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import type { CrawlLocks } from '../src/crawls/crawl-locks.js';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import { type TestDevice, registeredDevice, uuidV7 } from './support/device.js';
import { holdTransaction, waitForWaiting } from './support/locks.js';

type SignedIn = TestDevice & { token: string };

/** `CrawlLocks.inCrawl` itself, on the real database. */
describe('CrawlLocks.inCrawl', () => {
  let app: INestApplication;
  let ds: DataSource;
  let clock: FakeClock;
  let locks: CrawlLocks;

  beforeAll(async () => {
    ({ app, ds, clock } = await bootTestApp());
    // The class the app was booted with: the module graph is imported fresh for each boot.
    const { CrawlLocks: Booted } = await import('../src/crawls/crawl-locks.js');
    locks = app.get(Booted);
  });
  afterAll(async () => {
    await app.close();
    restoreDbName();
  });
  beforeEach(async () => {
    await ds.query('TRUNCATE persons, crawls CASCADE');
  });

  const identityOf = (device: TestDevice) => ({
    personId: device.personId,
    deviceId: device.deviceId,
  });

  async function started(device: SignedIn): Promise<string> {
    const crawlId = uuidV7();
    const now = clock.now().toISOString();
    const res = await request(app.getHttpServer())
      .post('/sync/push')
      .set('Authorization', `Bearer ${device.token}`)
      .send({
        sentAt: now,
        actions: [{ id: uuidV7(), type: 'start-crawl', happenedAt: now, crawlId }],
      });
    expect(res.body.results[0].status).toBe('accepted');
    return crawlId;
  }

  /** Whether another session can take the row's lock right now. */
  async function isLocked(table: 'persons' | 'crawls', id: string): Promise<boolean> {
    const rows: unknown[] = await ds.query(
      `SELECT id FROM ${table} WHERE id = $1 FOR UPDATE SKIP LOCKED`,
      [id],
    );
    return rows.length === 0;
  }

  it('runs the work with the caller, the needed persons and the crawl locked, and answers with its result', async () => {
    const caller = await registeredDevice(app);
    const other = await registeredDevice(app);
    const bystander = await registeredDevice(app);
    const crawlId = await started(caller);

    const result = await locks.inCrawl(
      identityOf(caller),
      crawlId,
      async () => [other.personId],
      async (_tx, crawl) => ({
        crawl: crawl.id,
        caller: await isLocked('persons', caller.personId),
        other: await isLocked('persons', other.personId),
        bystander: await isLocked('persons', bystander.personId),
        crawlRow: await isLocked('crawls', crawlId),
      }),
    );
    expect(result).toEqual({
      crawl: crawlId,
      caller: true,
      other: true,
      bystander: false,
      crawlRow: true,
    });
    expect(await isLocked('persons', caller.personId)).toBe(false);
    expect(await isLocked('crawls', crawlId)).toBe(false);
  });

  it('takes the persons before the crawl', async () => {
    const caller = await registeredDevice(app);
    const crawlId = await started(caller);

    const held = await holdTransaction(ds);
    try {
      await held.lockPerson(caller.personId);
      const work = vi.fn(async () => 'done');
      const call = locks.inCrawl(identityOf(caller), crawlId, async () => [], work);
      await waitForWaiting(ds, /persons/);
      expect(work).not.toHaveBeenCalled();
      // It waits for the person and holds nothing of the crawl yet.
      expect(await isLocked('crawls', crawlId)).toBe(false);
      await held.release();
      await expect(call).resolves.toBe('done');
    } finally {
      await held.release();
    }
  });

  it('runs again when the needs grew while it waited, and the work runs once', async () => {
    const caller = await registeredDevice(app);
    const late = await registeredDevice(app);
    const crawlId = await started(caller);

    const answers = [[], [late.personId], [late.personId], [late.personId]];
    const needs = vi.fn(async () => answers.shift() ?? [late.personId]);
    const work = vi.fn(async () => isLocked('persons', late.personId));
    await expect(locks.inCrawl(identityOf(caller), crawlId, needs, work)).resolves.toBe(true);
    expect(needs).toHaveBeenCalledTimes(4);
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('needs that shrink are no reason to run again', async () => {
    const caller = await registeredDevice(app);
    const gone = await registeredDevice(app);
    const crawlId = await started(caller);

    const answers = [[gone.personId], []];
    const needs = vi.fn(async () => answers.shift() ?? []);
    const work = vi.fn(async () => 'done');
    await expect(locks.inCrawl(identityOf(caller), crawlId, needs, work)).resolves.toBe('done');
    expect(needs).toHaveBeenCalledTimes(2);
  });

  it('answers 409 try_again after three tries whose needs kept growing, and never runs the work', async () => {
    const caller = await registeredDevice(app);
    const crawlId = await started(caller);

    // Someone new each time, and each of them has a row: one with no row is nobody to hold.
    const others: string[] = [];
    for (let i = 0; i < 6; i += 1) others.push((await registeredDevice(app)).personId);
    const needs = vi.fn(async () => [others.shift() as string]);
    const work = vi.fn(async () => 'done');
    await expect(locks.inCrawl(identityOf(caller), crawlId, needs, work)).rejects.toMatchObject({
      status: 409,
      response: { statusCode: 409, code: 'try_again' },
    });
    expect(needs).toHaveBeenCalledTimes(6);
    expect(work).not.toHaveBeenCalled();
    expect(await isLocked('crawls', crawlId)).toBe(false);
  });

  it('a needed person with no row is no error', async () => {
    const caller = await registeredDevice(app);
    const crawlId = await started(caller);
    const nobody = uuidV7();
    const work = vi.fn(async () => 'done');
    await expect(
      locks.inCrawl(identityOf(caller), crawlId, async () => [nobody], work),
    ).resolves.toBe('done');
  });

  it('a person with no row who is named only once the crawl is locked is no error either', async () => {
    const caller = await registeredDevice(app);
    const crawlId = await started(caller);
    const answers = [[], [uuidV7()]];
    const needs = vi.fn(async () => answers.shift() ?? []);
    const work = vi.fn(async () => 'done');
    await expect(locks.inCrawl(identityOf(caller), crawlId, needs, work)).resolves.toBe('done');
    expect(needs).toHaveBeenCalledTimes(2);
  });

  it('a caller with no row is 401 token_invalid', async () => {
    const owner = await registeredDevice(app);
    const crawlId = await started(owner);
    const work = vi.fn(async () => 'done');
    await expect(
      locks.inCrawl({ personId: uuidV7(), deviceId: uuidV7() }, crawlId, async () => [], work),
    ).rejects.toMatchObject({ status: 401, response: { code: 'token_invalid' } });
    expect(work).not.toHaveBeenCalled();
  });

  it('no crawl, or an ID that is no UUID, is 404 crawl_not_found', async () => {
    const caller = await registeredDevice(app);
    const needs = vi.fn(async () => []);
    const work = vi.fn(async () => 'done');
    for (const crawlId of [uuidV7(), 'not-a-crawl']) {
      await expect(locks.inCrawl(identityOf(caller), crawlId, needs, work)).rejects.toMatchObject({
        status: 404,
        response: { code: 'crawl_not_found' },
      });
    }
    expect(work).not.toHaveBeenCalled();
  });

  it('an error in the work rolls back what the work wrote', async () => {
    const caller = await registeredDevice(app);
    const crawlId = await started(caller);
    await expect(
      locks.inCrawl(
        identityOf(caller),
        crawlId,
        async () => [],
        async (tx) => {
          await tx.query('UPDATE crawls SET name = $2 WHERE id = $1', [crawlId, 'Written']);
          throw new Error('the work failed');
        },
      ),
    ).rejects.toThrow('the work failed');
    const rows: { name: string | null }[] = await ds.query(
      'SELECT name FROM crawls WHERE id = $1',
      [crawlId],
    );
    expect(rows[0]!.name).toBeNull();
  });
});
