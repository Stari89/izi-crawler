import type { INestApplication } from '@nestjs/common';
import request, { type Response } from 'supertest';
import type { DataSource } from 'typeorm';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import { type TestDevice, registeredDevice, uuidV7 } from './support/device.js';
import {
  type HeldTransaction,
  holdTransaction,
  settlesWithin,
  waitForWaiting,
} from './support/locks.js';

type SignedIn = TestDevice & { token: string };
type Change = { seq: string; kind: string; record_id: string; record: Record<string, unknown> };

/**
 * Requests that race on one crawl with several members. Joining is a later slice, so a second
 * member is a row the test inserts, under the locks a join will take. A race is held in place with a transaction the test owns: it
 * holds a row's lock until the requests are seen waiting where the test wants them.
 */
describe('a crawl with several members: locks', () => {
  let app: INestApplication;
  let ds: DataSource;
  let clock: FakeClock;
  let held: HeldTransaction[] = [];
  /** What the API logged as a warning during the test. */
  let warnings: string[] = [];

  beforeAll(async () => {
    ({ app, ds, clock } = await bootTestApp());
    const quiet = () => undefined;
    app.useLogger({
      log: quiet,
      error: quiet,
      warn: (message: unknown) => void warnings.push(String(message)),
    });
  });
  afterAll(async () => {
    await app.close();
    restoreDbName();
  });
  beforeEach(async () => {
    await ds.query('TRUNCATE persons, crawls CASCADE');
    warnings = [];
  });
  afterEach(async () => {
    // A failed test must not leave a lock for the next one.
    for (const one of held) await one.release().catch(() => undefined);
    held = [];
  });

  const iso = (date: Date) => date.toISOString();

  async function hold(): Promise<HeldTransaction> {
    const one = await holdTransaction(ds);
    held.push(one);
    return one;
  }

  /** Sends the request now; supertest sends only when the request is awaited. */
  const sent = (req: PromiseLike<Response>): Promise<Response> => Promise.resolve(req);

  const push = (device: SignedIn, actions: unknown[]) =>
    request(app.getHttpServer())
      .post('/sync/push')
      .set('Authorization', `Bearer ${device.token}`)
      .send({ sentAt: iso(clock.now()), actions });

  const end = (device: SignedIn, crawlId: string) =>
    request(app.getHttpServer())
      .post(`/crawls/${crawlId}/end`)
      .set('Authorization', `Bearer ${device.token}`);

  const deleteMe = (device: SignedIn) =>
    request(app.getHttpServer()).delete('/me').set('Authorization', `Bearer ${device.token}`);

  const setName = (name: string, happenedAt: Date = clock.now()) => ({
    id: uuidV7(),
    type: 'set-name',
    happenedAt: iso(happenedAt),
    name,
  });

  async function started(device: SignedIn): Promise<string> {
    const crawlId = uuidV7();
    const res = await push(device, [
      { id: uuidV7(), type: 'start-crawl', happenedAt: iso(clock.now()), crawlId },
    ]);
    expect(res.body.results[0].status).toBe('accepted');
    return crawlId;
  }

  /**
   * Makes the device's person a member, the way a join will: with the person's row and then the
   * crawl's locked, and only while the crawl is on. Answers whether it did.
   */
  function addMember(crawlId: string, device: SignedIn): Promise<boolean> {
    return ds.transaction(async (tx) => {
      await tx.query('SELECT id FROM persons WHERE id = $1 FOR UPDATE', [device.personId]);
      const on: unknown[] = await tx.query(
        'SELECT id FROM crawls WHERE id = $1 AND ended_at IS NULL FOR UPDATE',
        [crawlId],
      );
      if (on.length === 0) return false;
      await tx.query(
        'INSERT INTO crawl_members (crawl_id, person_id, is_admin, joined_at) VALUES ($1, $2, false, $3)',
        [crawlId, device.personId, clock.now()],
      );
      return true;
    });
  }

  const deadlocksLogged = () => warnings.filter((one) => one.includes('deadlock'));

  const crawlFeed = (crawlId: string): Promise<Change[]> =>
    ds.query(
      'SELECT seq, kind, record_id, record FROM crawl_changes WHERE crawl_id = $1 ORDER BY seq',
      [crawlId],
    );

  const personFeed = (personId: string): Promise<Change[]> =>
    ds.query(
      'SELECT seq, kind, record_id, record FROM person_changes WHERE person_id = $1 ORDER BY seq',
      [personId],
    );

  const expectGapless = (changes: Change[]) =>
    expect(changes.map((c) => Number(c.seq))).toEqual(changes.map((_, index) => index + 1));

  async function endedAt(crawlId: string): Promise<Date | null> {
    const rows: { ended_at: Date | null }[] = await ds.query(
      'SELECT ended_at FROM crawls WHERE id = $1',
      [crawlId],
    );
    return rows[0]!.ended_at;
  }

  it('End, while someone becomes a member and sends a name: both are answered 200', async () => {
    const admin = await registeredDevice(app);
    const joiner = await registeredDevice(app);
    const crawlId = await started(admin);
    const feedAtStart = (await crawlFeed(crawlId)).length;

    // End has read the members (the admin alone) and waits for the admin's row.
    const adminRow = await hold();
    await adminRow.lockPerson(admin.personId);
    const ending = sent(end(admin, crawlId));
    await waitForWaiting(ds, /persons/);

    // The joiner becomes a member behind End's back, and End moves on to wait for the crawl.
    await addMember(crawlId, joiner);
    const crawlRow = await hold();
    await crawlRow.lockCrawl(crawlId);
    await adminRow.release();
    await waitForWaiting(ds, /crawls/, 1);

    // The joiner's push holds the joiner's row and waits for the crawl too, behind End.
    const pushing = sent(push(joiner, [setName('Cene')]));
    await waitForWaiting(ds, /crawls/, 2);
    await crawlRow.release();

    const [ended, pushed] = await Promise.all([ending, pushing]);
    expect(pushed.status).toBe(200);
    expect(pushed.body.results[0].status).toBe('accepted');
    expect(ended.status).toBe(200);
    expect(await endedAt(crawlId)).not.toBeNull();

    // The member End did not know about at first is told of the end as well.
    const joinerFeed = await personFeed(joiner.personId);
    expect(joinerFeed.at(-1)).toMatchObject({ kind: 'crawl', record_id: crawlId });
    expect(joinerFeed.at(-1)!.record.endedAt).toEqual(expect.any(String));
    expectGapless(joinerFeed);
    expectGapless(await personFeed(admin.personId));
    // End saw it needed one more person and stood back: the push went first, so the name is in
    // the crawl, and the end is the crawl's last change. Nobody lost a deadlock on the way.
    const feed = await crawlFeed(crawlId);
    expectGapless(feed);
    expect(feed.slice(feedAtStart).map((c) => [c.kind, c.record.name ?? null])).toEqual([
      ['member', 'Cene'],
      ['crawl', null],
      ['crawl-details', null],
    ]);
    expect(deadlocksLogged()).toEqual([]);
  });

  it('a push that loses a deadlock is run again and answered 200', async () => {
    const admin = await registeredDevice(app);
    const member = await registeredDevice(app);
    const crawlId = await started(admin);
    await addMember(crawlId, member);

    // The push holds the member's row and waits for the crawl; the test holds the crawl and
    // then asks for the member's row. The database ends the one that waited first: the push.
    const other = await hold();
    await other.lockCrawl(crawlId);
    const pushing = sent(push(member, [setName('Bor')]));
    await waitForWaiting(ds, /crawls/);
    await other.lockPerson(member.personId);
    await other.release();

    const pushed = await pushing;
    expect(pushed.status).toBe(200);
    expect(pushed.body.results[0].status).toBe('accepted');
    const rows: { name: string }[] = await ds.query('SELECT name FROM persons WHERE id = $1', [
      member.personId,
    ]);
    expect(rows[0]!.name).toBe('Bor');
    expect((await crawlFeed(crawlId)).at(-1)).toMatchObject({
      kind: 'member',
      record_id: member.personId,
      record: { name: 'Bor' },
    });
    expectGapless(await crawlFeed(crawlId));
    expectGapless(await personFeed(member.personId));
    // The try that lost left nothing behind, and the deadlock is in the log.
    expect(
      await ds.query('SELECT status FROM processed_actions WHERE person_id = $1', [
        member.personId,
      ]),
    ).toEqual([{ status: 'accepted' }]);
    expect(deadlocksLogged()).toHaveLength(1);
    expect(deadlocksLogged()[0]).toContain('try 1 of 3');
  });

  it('"Delete my data" that loses a deadlock is run again and answered 204', async () => {
    const admin = await registeredDevice(app);
    const member = await registeredDevice(app);
    const crawlId = await started(admin);
    await addMember(crawlId, member);

    const other = await hold();
    await other.lockCrawl(crawlId);
    const deleting = sent(deleteMe(member));
    await waitForWaiting(ds, /crawls/);
    await other.lockPerson(member.personId);
    await other.release();

    expect((await deleting).status).toBe(204);
    expect(await ds.query('SELECT 1 FROM persons WHERE id = $1', [member.personId])).toEqual([]);
    expect((await crawlFeed(crawlId)).at(-1)).toMatchObject({
      kind: 'member',
      record_id: member.personId,
      record: null,
    });
    expect(deadlocksLogged()).toHaveLength(1);
  });

  it('"Delete my data" of a member of two crawls, one ended: it holds both crawls while it waits, and both are told', async () => {
    const admin = await registeredDevice(app);
    const member = await registeredDevice(app);
    const earlier = await started(admin);
    await addMember(earlier, member);
    expect((await end(admin, earlier)).status).toBe(200);
    const later = await started(admin);
    await addMember(later, member);
    const [lower, higher] = [earlier, later].sort();

    const isLocked = async (crawlId: string) =>
      (await ds.query('SELECT id FROM crawls WHERE id = $1 FOR UPDATE SKIP LOCKED', [crawlId]))
        .length === 0;

    // The test holds the crawl that comes second; the delete has the first and waits.
    const crawlRow = await hold();
    await crawlRow.lockCrawl(higher!);
    const deleting = sent(deleteMe(member));
    await waitForWaiting(ds, /crawls/);
    expect(await isLocked(lower!)).toBe(true);
    await crawlRow.release();

    expect((await deleting).status).toBe(204);
    for (const crawlId of [earlier, later]) {
      expect((await crawlFeed(crawlId)).at(-1)).toMatchObject({
        kind: 'member',
        record_id: member.personId,
        record: null,
      });
      expectGapless(await crawlFeed(crawlId));
    }
    expect(deadlocksLogged()).toEqual([]);
  });

  it('End, while another member deletes their data: both are answered, and only who is left is told', async () => {
    const admin = await registeredDevice(app);
    const member = await registeredDevice(app);
    const crawlId = await started(admin);
    await addMember(crawlId, member);
    const adminFeedBefore = (await personFeed(admin.personId)).length;

    // The delete holds the member's row and waits for the crawl; End needs the member's row.
    const crawlRow = await hold();
    await crawlRow.lockCrawl(crawlId);
    const deleting = sent(deleteMe(member));
    await waitForWaiting(ds, /crawls/);
    const ending = sent(end(admin, crawlId));
    await waitForWaiting(ds, /persons/);
    await crawlRow.release();

    const [deleted, ended] = await Promise.all([deleting, ending]);
    expect(deleted.status).toBe(204);
    expect(ended.status).toBe(200);
    expect(await endedAt(crawlId)).not.toBeNull();
    const feed = await crawlFeed(crawlId);
    expectGapless(feed);
    expect(feed.slice(-3).map((c) => [c.kind, c.record_id])).toEqual([
      ['member', member.personId],
      ['crawl', crawlId],
      ['crawl-details', crawlId],
    ]);
    expect(await personFeed(admin.personId)).toHaveLength(adminFeedBefore + 1);
    expect(deadlocksLogged()).toEqual([]);
  });

  it('two admins end the crawl at the same moment: one end, the same answer for both', async () => {
    const first = await registeredDevice(app);
    const second = await registeredDevice(app);
    const crawlId = await started(first);
    await addMember(crawlId, second);
    await ds.query('UPDATE crawl_members SET is_admin = true WHERE crawl_id = $1', [crawlId]);

    // One End holds both admins' rows and waits for the crawl; the other waits for the rows.
    const crawlRow = await hold();
    await crawlRow.lockCrawl(crawlId);
    const endingFirst = sent(end(first, crawlId));
    await waitForWaiting(ds, /crawls/);
    const endingSecond = sent(end(second, crawlId));
    await waitForWaiting(ds, /persons/);
    await crawlRow.release();

    const [a, b] = await Promise.all([endingFirst, endingSecond]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.body).toEqual(b.body);
    const ends = (await crawlFeed(crawlId)).filter((c) => c.kind === 'crawl' && c.record.endedAt);
    expect(ends).toHaveLength(1);
    for (const device of [first, second]) {
      const told = (await personFeed(device.personId)).filter(
        (c) => c.kind === 'crawl' && c.record.endedAt,
      );
      expect(told).toHaveLength(1);
    }
    expect(deadlocksLogged()).toEqual([]);
  });

  it("a push takes the lock of the person's crawl that is on before its first action", async () => {
    const admin = await registeredDevice(app);
    const member = await registeredDevice(app);
    const crawlId = await started(admin);
    await addMember(crawlId, member);
    expect((await push(member, [setName('Bor')])).status).toBe(200);
    const feedBefore = await crawlFeed(crawlId);

    // An older name is accepted and writes nothing: the push has no other reason to wait.
    const crawlRow = await hold();
    await crawlRow.lockCrawl(crawlId);
    const older = new Date(clock.now().getTime() - 600_000);
    const pushing = sent(push(member, [setName('Older', older)]));
    await waitForWaiting(ds, /crawls/);
    await crawlRow.release();

    const pushed = await pushing;
    expect(pushed.status).toBe(200);
    expect(pushed.body.results[0].status).toBe('accepted');
    expect(await crawlFeed(crawlId)).toEqual(feedBefore);
  });

  it('a push does not wait for an ended crawl, and a new name writes nothing into it', async () => {
    const admin = await registeredDevice(app);
    const member = await registeredDevice(app);
    const crawlId = await started(admin);
    await addMember(crawlId, member);
    expect((await end(admin, crawlId)).status).toBe(200);
    const feedBefore = await crawlFeed(crawlId);

    const crawlRow = await hold();
    await crawlRow.lockCrawl(crawlId);
    const pushing = sent(push(member, [setName('Bor')]));
    expect(await settlesWithin(pushing, 3000)).toBe(true);
    await crawlRow.release();

    const pushed = await pushing;
    expect(pushed.status).toBe(200);
    expect(pushed.body.results[0].status).toBe('accepted');
    expect(await crawlFeed(crawlId)).toEqual(feedBefore);
  });

  it("a stranger's End is answered 404 without waiting for a member's row", async () => {
    const admin = await registeredDevice(app);
    const stranger = await registeredDevice(app);
    const crawlId = await started(admin);

    const adminRow = await hold();
    await adminRow.lockPerson(admin.personId);
    const ending = sent(end(stranger, crawlId));
    expect(await settlesWithin(ending, 3000)).toBe(true);
    await adminRow.release();

    const res = await ending;
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ code: 'crawl_not_found' });
    expect(await endedAt(crawlId)).toBeNull();
  });

  it('End, a join and the joiner’s push at the same moment, ten times: all answered, whoever got in is told of the end, no deadlock', async () => {
    for (let round = 0; round < 10; round++) {
      const admin = await registeredDevice(app);
      const joiner = await registeredDevice(app);
      const crawlId = await started(admin);

      const [ended, joined, pushed] = await Promise.all([
        sent(end(admin, crawlId)),
        addMember(crawlId, joiner),
        sent(push(joiner, [setName(`Cene ${round}`)])),
      ]);
      expect(ended.status).toBe(200);
      expect(pushed.status).toBe(200);
      expect(pushed.body.results[0].status).toBe('accepted');

      const feed = await crawlFeed(crawlId);
      expectGapless(feed);
      expectGapless(await personFeed(admin.personId));
      const joinerFeed = await personFeed(joiner.personId);
      expectGapless(joinerFeed);
      // Nothing is written into the crawl after its end: the end's two changes are the last.
      const endIndex = feed.findIndex((c) => c.kind === 'crawl' && c.record.endedAt !== null);
      expect(endIndex).toBe(feed.length - 2);
      expect(feed.at(-1)).toMatchObject({ kind: 'crawl-details', record: { inviteCode: null } });
      // Whoever became a member before the end is told of it; whoever came too late is no member.
      const told = joinerFeed.some((c) => c.kind === 'crawl' && c.record.endedAt);
      expect(told).toBe(joined);
      const rows: unknown[] = await ds.query(
        'SELECT 1 FROM crawl_members WHERE crawl_id = $1 AND person_id = $2',
        [crawlId, joiner.personId],
      );
      expect(rows).toHaveLength(joined ? 1 : 0);
    }
    expect(deadlocksLogged()).toEqual([]);
  }, 30_000);
});
