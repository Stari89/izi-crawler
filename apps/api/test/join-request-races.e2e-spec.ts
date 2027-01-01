import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import type { DataSource } from 'typeorm';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import { uuidV7 } from './support/device.js';
import { type Admin, type SignedIn, expectGapless, joining } from './support/joining.js';
import {
  type HeldTransaction,
  holdTransaction,
  settlesWithin,
  waitForWaiting,
} from './support/locks.js';

/**
 * The calls on join requests against each other and against End, the push and "Delete my data".
 * Each race is held in place: the test owns a transaction that holds a row, lets the two calls
 * run up to the locks they must wait for, and then lets go. Every transaction locks persons in
 * ascending ID and then crawls, so none of these may deadlock: the log must stay empty of them.
 */
describe('join requests, at the same moment as something else', () => {
  let app: INestApplication;
  let ds: DataSource;
  let clock: FakeClock;
  let held: HeldTransaction[] = [];
  let warnings: string[] = [];
  let errors: string[] = [];

  const j = joining(() => ({ app, ds, clock }));

  beforeAll(async () => {
    ({ app, ds, clock } = await bootTestApp());
    app.useLogger({
      log: () => undefined,
      error: (message: unknown) => void errors.push(String(message)),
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
    errors = [];
  });
  afterEach(async () => {
    for (const one of held) await one.release().catch(() => undefined);
    held = [];
  });

  /** Sends the request now; supertest sends only when the request is awaited. */
  const sent = (req: PromiseLike<Response>): Promise<Response> => Promise.resolve(req);
  const PERSONS = /FROM persons/;
  const CRAWLS = /crawls/;

  async function hold(): Promise<HeldTransaction> {
    const one = await holdTransaction(ds);
    held.push(one);
    return one;
  }

  /** Nothing deadlocked and nothing failed unexpectedly. */
  function expectQuiet(): void {
    expect(warnings.filter((w) => /deadlock/i.test(w))).toEqual([]);
    expect(errors).toEqual([]);
  }

  /** A second admin: let in, then made one by hand (making an admin is a later slice). */
  async function secondAdmin(admin: Admin, name = 'Dora'): Promise<SignedIn> {
    const device = await j.person(name);
    await j.letIn(admin, device);
    await ds.query('UPDATE crawl_members SET is_admin = true WHERE crawl_id = $1', [admin.crawlId]);
    return device;
  }

  const myRequestStatuses = async (device: SignedIn) =>
    (await j.personFeed(device))
      .filter((c) => c.kind === 'join-request')
      .map((c) => (c.record ? c.record.status : 'gone'));

  async function expectFeedsGapless(admin: Admin, ...devices: SignedIn[]): Promise<void> {
    expectGapless(await j.crawlFeed(admin.crawlId));
    for (const device of devices) {
      if ((await ds.query('SELECT 1 FROM persons WHERE id = $1', [device.personId])).length > 0) {
        expectGapless(await j.personFeed(device));
      }
    }
  }

  describe('let in, against End by another admin', () => {
    it('the answer is first: the person is let in, and the crawl then ends for them too', async () => {
      const admin = await j.adminWithCrawl();
      const dora = await secondAdmin(admin);
      const borut = await j.person('Borut');
      const requestId = await j.asked(borut, admin);

      const crawlRow = await hold();
      await crawlRow.lockCrawl(admin.crawlId);
      const answering = sent(j.answer(admin, admin.crawlId, requestId, 'let-in'));
      await waitForWaiting(ds, CRAWLS);
      const ending = sent(j.end(dora, admin.crawlId));
      await waitForWaiting(ds, PERSONS);
      await crawlRow.release();

      const [answered, ended] = await Promise.all([answering, ending]);
      expect(answered.status).toBe(200);
      expect(ended.status).toBe(200);
      expect(await j.members(admin.crawlId)).toHaveLength(3);
      expect(await j.requestRows(admin.crawlId)).toEqual([]);
      expect((await j.personFeed(borut)).slice(-3)).toMatchObject([
        { kind: 'crawl', record: { endedAt: null } },
        { kind: 'join-request', record: { status: 'let-in' } },
        { kind: 'crawl', record: { endedAt: expect.any(String) } },
      ]);
      await expectFeedsGapless(admin, borut, dora);
      expectQuiet();
    });

    it('the End is first: the answer is 409 crawl_ended, and the person is told it ended', async () => {
      const admin = await j.adminWithCrawl();
      const dora = await secondAdmin(admin);
      const borut = await j.person('Borut');
      const requestId = await j.asked(borut, admin);

      const crawlRow = await hold();
      await crawlRow.lockCrawl(admin.crawlId);
      const ending = sent(j.end(dora, admin.crawlId));
      await waitForWaiting(ds, CRAWLS);
      const answering = sent(j.answer(admin, admin.crawlId, requestId, 'let-in'));
      await waitForWaiting(ds, PERSONS);
      await crawlRow.release();

      const [answered, ended] = await Promise.all([answering, ending]);
      expect(ended.status).toBe(200);
      expect(answered.status).toBe(409);
      expect(answered.body).toMatchObject({ code: 'crawl_ended' });
      expect(await j.members(admin.crawlId)).toHaveLength(2);
      expect(await myRequestStatuses(borut)).toEqual(['waiting', 'ended']);
      expect((await j.personFeed(borut)).some((c) => c.kind === 'crawl')).toBe(false);
      await expectFeedsGapless(admin, borut, dora);
      expectQuiet();
    });
  });

  describe('let in, against the requester’s cancel', () => {
    it('the answer is first: the person is in, and the cancel finds nothing to cancel', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      const requestId = await j.asked(borut, admin);

      const crawlRow = await hold();
      await crawlRow.lockCrawl(admin.crawlId);
      const answering = sent(j.answer(admin, admin.crawlId, requestId, 'let-in'));
      await waitForWaiting(ds, CRAWLS);
      const cancelling = sent(j.cancel(borut, requestId));
      await waitForWaiting(ds, PERSONS);
      await crawlRow.release();

      const [answered, cancelled] = await Promise.all([answering, cancelling]);
      expect(answered.status).toBe(200);
      expect(cancelled.status).toBe(204);
      expect(await j.members(admin.crawlId)).toHaveLength(2);
      expect(await myRequestStatuses(borut)).toEqual(['waiting', 'let-in']);
      await expectFeedsGapless(admin, borut);
      expectQuiet();
    });

    it('the cancel is first: the answer is 409 request_gone, and nobody is let in', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      const requestId = await j.asked(borut, admin);

      const crawlRow = await hold();
      await crawlRow.lockCrawl(admin.crawlId);
      const cancelling = sent(j.cancel(borut, requestId));
      await waitForWaiting(ds, CRAWLS);
      const answering = sent(j.answer(admin, admin.crawlId, requestId, 'let-in'));
      await waitForWaiting(ds, PERSONS);
      await crawlRow.release();

      const [answered, cancelled] = await Promise.all([answering, cancelling]);
      expect(cancelled.status).toBe(204);
      expect(answered.status).toBe(409);
      expect(answered.body).toMatchObject({ code: 'request_gone' });
      expect(await j.members(admin.crawlId)).toHaveLength(1);
      expect(await myRequestStatuses(borut)).toEqual(['waiting', 'gone']);
      expect(
        (await j.crawlFeed(admin.crawlId)).filter((c) => c.record_id === requestId),
      ).toHaveLength(2);
      await expectFeedsGapless(admin, borut);
      expectQuiet();
    });
  });

  describe('let in, against the requester’s "Delete my data"', () => {
    it('the answer is first: the person is let in and then taken out again', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      const requestId = await j.asked(borut, admin);
      const before = (await j.crawlFeed(admin.crawlId)).length;

      const crawlRow = await hold();
      await crawlRow.lockCrawl(admin.crawlId);
      const answering = sent(j.answer(admin, admin.crawlId, requestId, 'let-in'));
      await waitForWaiting(ds, CRAWLS);
      const deleting = sent(j.deleteMe(borut));
      await waitForWaiting(ds, PERSONS);
      await crawlRow.release();

      const [answered, deleted] = await Promise.all([answering, deleting]);
      expect(answered.status).toBe(200);
      expect(deleted.status).toBe(204);
      expect(await j.members(admin.crawlId)).toMatchObject([{ person_id: admin.personId }]);
      expect((await j.crawlFeed(admin.crawlId)).slice(before)).toMatchObject([
        // The deletion took the name out of the record the let-in wrote.
        { kind: 'member', record_id: borut.personId, record: { name: null } },
        { kind: 'join-request', record_id: requestId, record: null },
        { kind: 'member', record_id: borut.personId, record: null },
      ]);
      await expectFeedsGapless(admin);
      expectQuiet();
    });

    it('the delete is first: the answer is 409 request_gone, and the crawl’s feed says the request went', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      const requestId = await j.asked(borut, admin);
      const before = (await j.crawlFeed(admin.crawlId)).length;

      const crawlRow = await hold();
      await crawlRow.lockCrawl(admin.crawlId);
      const deleting = sent(j.deleteMe(borut));
      await waitForWaiting(ds, CRAWLS);
      const answering = sent(j.answer(admin, admin.crawlId, requestId, 'let-in'));
      await waitForWaiting(ds, PERSONS);
      await crawlRow.release();

      const [answered, deleted] = await Promise.all([answering, deleting]);
      expect(deleted.status).toBe(204);
      expect(answered.status).toBe(409);
      expect(answered.body).toMatchObject({ code: 'request_gone' });
      expect(await j.members(admin.crawlId)).toHaveLength(1);
      expect((await j.crawlFeed(admin.crawlId)).slice(before)).toMatchObject([
        { kind: 'join-request', record_id: requestId, record: null },
      ]);
      expect(await ds.query('SELECT 1 FROM join_requests')).toEqual([]);
      await expectFeedsGapless(admin);
      expectQuiet();
    });
  });

  it('two admins answer at the same moment: the first answer counts, the other is 409 request_gone', async () => {
    const admin = await j.adminWithCrawl();
    const dora = await secondAdmin(admin);
    const borut = await j.person('Borut');
    const requestId = await j.asked(borut, admin);

    const crawlRow = await hold();
    await crawlRow.lockCrawl(admin.crawlId);
    const letting = sent(j.answer(admin, admin.crawlId, requestId, 'let-in'));
    await waitForWaiting(ds, CRAWLS);
    const declining = sent(j.answer(dora, admin.crawlId, requestId, 'decline'));
    await waitForWaiting(ds, PERSONS);
    await crawlRow.release();

    const [letIn, declined] = await Promise.all([letting, declining]);
    expect(letIn.status).toBe(200);
    expect(declined.status).toBe(409);
    expect(declined.body).toMatchObject({ code: 'request_gone' });
    expect(await j.members(admin.crawlId)).toHaveLength(3);
    expect(await myRequestStatuses(borut)).toEqual(['waiting', 'let-in']);
    await expectFeedsGapless(admin, borut, dora);
    expectQuiet();
  });

  describe('a waiting person’s push holds their row and waits for the crawl', () => {
    /** The push has the requester's row and waits for the crawl; `other` must wait for the row. */
    async function pushThen(
      admin: Admin,
      borut: SignedIn,
      other: () => PromiseLike<Response>,
    ): Promise<[Response, Response]> {
      const crawlRow = await hold();
      await crawlRow.lockCrawl(admin.crawlId);
      const pushing = sent(j.push(borut, [{ type: 'set-name', name: 'Bor' }]));
      // The push waits for the crawl it has a request in, before its first action.
      await waitForWaiting(ds, CRAWLS);
      const second = sent(other());
      await waitForWaiting(ds, PERSONS);
      await crawlRow.release();
      return Promise.all([pushing, second]);
    }

    it('End waits for the requester’s row too: both are answered', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      const requestId = await j.asked(borut, admin);

      const [pushed, ended] = await pushThen(admin, borut, () => j.end(admin, admin.crawlId));
      expect(pushed.status).toBe(200);
      expect(pushed.body.results[0].status).toBe('accepted');
      expect(ended.status).toBe(200);
      expect(await myRequestStatuses(borut)).toEqual(['waiting', 'ended']);
      expect(
        (await j.crawlFeed(admin.crawlId))
          .filter((c) => c.record_id === requestId)
          .map((c) => c.record?.name ?? null),
      ).toEqual(['Borut', 'Bor', null]);
      await expectFeedsGapless(admin, borut);
      expectQuiet();
    });

    it('a change of "Who lets people in" waits for the requester’s row too', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      await j.asked(borut, admin);

      const [pushed, changed] = await pushThen(admin, borut, () =>
        j.settings(admin, admin.crawlId, { letsIn: 'members' }),
      );
      expect(pushed.status).toBe(200);
      expect(changed.status).toBe(200);
      expect((await j.personFeed(borut)).at(-1)).toMatchObject({
        kind: 'join-request',
        record: { status: 'waiting', answeredBy: 'members' },
      });
      await expectFeedsGapless(admin, borut);
      expectQuiet();
    });

    it('"Delete my data" of the only member waits for the requester’s row too', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      await j.asked(borut, admin);

      const [pushed, deleted] = await pushThen(admin, borut, () => j.deleteMe(admin));
      expect(pushed.status).toBe(200);
      expect(deleted.status).toBe(204);
      expect(await ds.query('SELECT 1 FROM crawls WHERE id = $1', [admin.crawlId])).toEqual([]);
      expect(await myRequestStatuses(borut)).toEqual(['waiting', 'ended']);
      expectGapless(await j.personFeed(borut));
      expectQuiet();
    });

    it('the push takes that lock before its first action, even when no action writes to the crawl', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      await j.asked(borut, admin);

      const crawlRow = await hold();
      await crawlRow.lockCrawl(admin.crawlId);
      const pushing = sent(j.push(borut, []));
      await waitForWaiting(ds, CRAWLS);
      await crawlRow.release();
      expect((await pushing).status).toBe(200);
    });

    it('a push does not wait for a crawl the person was declined in', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      const requestId = await j.asked(borut, admin);
      expect((await j.answer(admin, admin.crawlId, requestId, 'decline')).status).toBe(200);

      const crawlRow = await hold();
      await crawlRow.lockCrawl(admin.crawlId);
      const pushing = sent(j.push(borut, [{ type: 'set-name', name: 'Bor' }]));
      expect(await settlesWithin(pushing, 2000)).toBe(true);
      expect((await pushing).status).toBe(200);
    });
  });

  describe('someone asks while a call that must tell them is on its way', () => {
    /**
     * A call waits for a person's row with the statement that locks its persons, and holds no
     * lock on the crawl while it does: persons come before crawls, on a second try too.
     */
    async function waitsForPersonsWithoutTheCrawl(crawlId: string): Promise<void> {
      // Let the waiter that was just let go move on to its next wait.
      await new Promise((resolve) => setTimeout(resolve, 300));
      await waitForWaiting(ds, PERSONS);
      const free: unknown[] = await ds.query(
        'SELECT id FROM crawls WHERE id = $1 FOR UPDATE SKIP LOCKED',
        [crawlId],
      );
      expect(free).toHaveLength(1);
    }

    it('End read who to tell before the ask: it runs again, and the new request ends too', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');

      // End has read its needs (nobody waits yet) and waits for the admin's row.
      const adminRow = await hold();
      await adminRow.lockPerson(admin.personId);
      const ending = sent(j.end(admin, admin.crawlId));
      await waitForWaiting(ds, PERSONS);
      const requestId = await j.asked(borut, admin);
      // Its first try finds the new requester once it holds the crawl, and lets everything go.
      // The second must take the requester's row before the crawl's, not after.
      const requesterRow = await hold();
      await requesterRow.lockPerson(borut.personId);
      await adminRow.release();
      await waitsForPersonsWithoutTheCrawl(admin.crawlId);
      await requesterRow.release();

      expect((await ending).status).toBe(200);
      expect(await j.requestRows(admin.crawlId)).toEqual([]);
      expect(await myRequestStatuses(borut)).toEqual(['waiting', 'ended']);
      expect(
        (await j.crawlFeed(admin.crawlId)).filter((c) => c.record_id === requestId),
      ).toHaveLength(2);
      await expectFeedsGapless(admin, borut);
      expectQuiet();
    });

    it('"Delete my data" of the only member read who to tell before the ask: it runs again', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');

      const adminRow = await hold();
      await adminRow.lockPerson(admin.personId);
      const deleting = sent(j.deleteMe(admin));
      await waitForWaiting(ds, PERSONS);
      await j.asked(borut, admin);
      const requesterRow = await hold();
      await requesterRow.lockPerson(borut.personId);
      await adminRow.release();
      await waitsForPersonsWithoutTheCrawl(admin.crawlId);
      await requesterRow.release();

      expect((await deleting).status).toBe(204);
      expect(await ds.query('SELECT 1 FROM crawls WHERE id = $1', [admin.crawlId])).toEqual([]);
      expect(await ds.query('SELECT 1 FROM join_requests')).toEqual([]);
      expect(await myRequestStatuses(borut)).toEqual(['waiting', 'ended']);
      expectGapless(await j.personFeed(borut));
      expectQuiet();
    });

    it('an ask waits for the crawl’s lock, and finds the crawl ended: 404, and no miss', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');

      const crawlRow = await hold();
      await crawlRow.lockCrawl(admin.crawlId);
      const asking = sent(j.ask(borut, admin.code));
      await waitForWaiting(ds, CRAWLS);
      await crawlRow.query('UPDATE crawls SET ended_at = $2, invite_code = NULL WHERE id = $1', [
        admin.crawlId,
        clock.now(),
      ]);
      await crawlRow.release();

      const res = await asking;
      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ code: 'invite_not_found' });
      expect(await ds.query('SELECT 1 FROM join_requests')).toEqual([]);
      expect(
        await ds.query('SELECT invite_misses FROM devices WHERE id = $1', [borut.deviceId]),
      ).toEqual([{ invite_misses: 0 }]);
    });
  });

  describe('the crawl goes while a call is on its way to it', () => {
    it('an ask finds the crawl deleted: 404 invite_not_found, and no miss', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');

      const crawlRow = await hold();
      await crawlRow.lockCrawl(admin.crawlId);
      const asking = sent(j.ask(borut, admin.code));
      await waitForWaiting(ds, CRAWLS);
      await crawlRow.query('DELETE FROM crawls WHERE id = $1', [admin.crawlId]);
      await crawlRow.release();

      const res = await asking;
      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ code: 'invite_not_found' });
      expect(
        await ds.query('SELECT invite_misses FROM devices WHERE id = $1', [borut.deviceId]),
      ).toEqual([{ invite_misses: 0 }]);
      expectQuiet();
    });

    it('a cancel finds the crawl deleted, and its request with it: 204', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      const requestId = await j.asked(borut, admin);

      const crawlRow = await hold();
      await crawlRow.lockCrawl(admin.crawlId);
      const cancelling = sent(j.cancel(borut, requestId));
      await waitForWaiting(ds, CRAWLS);
      await crawlRow.query('DELETE FROM crawls WHERE id = $1', [admin.crawlId]);
      await crawlRow.release();

      expect((await cancelling).status).toBe(204);
      expectQuiet();
    });
  });

  describe('a request changes between a cancel’s first look and its locks', () => {
    it('it was declined meanwhile: the cancel closes it, with nothing more in the crawl’s feed', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      const requestId = await j.asked(borut, admin);

      const crawlRow = await hold();
      await crawlRow.lockCrawl(admin.crawlId);
      const cancelling = sent(j.cancel(borut, requestId));
      await waitForWaiting(ds, CRAWLS);
      await crawlRow.query(
        `UPDATE join_requests SET status = 'declined', answered_at = $2 WHERE id = $1`,
        [requestId, clock.now()],
      );
      const crawlBefore = await j.crawlFeed(admin.crawlId);
      await crawlRow.release();

      expect((await cancelling).status).toBe(204);
      expect(await j.requestRows(admin.crawlId)).toEqual([]);
      expect(await j.crawlFeed(admin.crawlId)).toEqual(crawlBefore);
      expect(await myRequestStatuses(borut)).toEqual(['waiting', 'gone']);
      expectQuiet();
    });

    it('the same ID waits in another crawl by then: the cancel leaves it alone', async () => {
      const admin = await j.adminWithCrawl();
      const other = await j.adminWithCrawl('Dora');
      const borut = await j.person('Borut');
      const requestId = await j.asked(borut, admin);

      const crawlRow = await hold();
      await crawlRow.lockCrawl(admin.crawlId);
      const cancelling = sent(j.cancel(borut, requestId));
      await waitForWaiting(ds, CRAWLS);
      // What a second cancel and a new ask with the same ID would leave.
      await crawlRow.query('UPDATE join_requests SET crawl_id = $2 WHERE id = $1', [
        requestId,
        other.crawlId,
      ]);
      await crawlRow.release();

      expect((await cancelling).status).toBe(204);
      expect(await j.requestRows(other.crawlId)).toEqual([{ id: requestId, status: 'waiting' }]);
      expect((await j.crawlFeed(other.crawlId)).filter((c) => c.kind === 'join-request')).toEqual(
        [],
      );
      expectQuiet();
    });

    it('a declined one waits again by then: the cancel, with the person’s lock only, leaves it alone', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      const requestId = await j.asked(borut, admin);
      expect((await j.answer(admin, admin.crawlId, requestId, 'decline')).status).toBe(200);

      const personRow = await hold();
      await personRow.lockPerson(borut.personId);
      const cancelling = sent(j.cancel(borut, requestId));
      await waitForWaiting(ds, PERSONS);
      await personRow.query(
        `UPDATE join_requests SET status = 'waiting', answered_at = NULL WHERE id = $1`,
        [requestId],
      );
      await personRow.release();

      expect((await cancelling).status).toBe(204);
      expect(await j.requestRows(admin.crawlId)).toEqual([{ id: requestId, status: 'waiting' }]);
      expectQuiet();
    });
  });

  describe('those who were declined are held too', () => {
    async function declined(admin: Admin, name: string): Promise<SignedIn> {
      const device = await j.person(name);
      const requestId = await j.asked(device, admin);
      expect((await j.answer(admin, admin.crawlId, requestId, 'decline')).status).toBe(200);
      return device;
    }

    /** The call waits for the declined person's row, and holds no crawl while it does. */
    async function waitsForTheDeclined(
      admin: Admin,
      call: () => PromiseLike<Response>,
      status: number,
    ): Promise<void> {
      const borut = await declined(admin, 'Borut');
      const row = await hold();
      await row.lockPerson(borut.personId);
      const calling = sent(call());
      await waitForWaiting(ds, PERSONS);
      expect(
        await ds.query('SELECT id FROM crawls WHERE id = $1 FOR UPDATE SKIP LOCKED', [
          admin.crawlId,
        ]),
      ).toHaveLength(1);
      await row.release();
      expect((await calling).status).toBe(status);
      expect(await myRequestStatuses(borut)).toEqual(['waiting', 'declined', 'gone']);
      expectQuiet();
    }

    it('End takes a declined person’s row before the crawl’s', async () => {
      const admin = await j.adminWithCrawl();
      await waitsForTheDeclined(admin, () => j.end(admin, admin.crawlId), 200);
    });

    it('"Delete my data" of the only member takes a declined person’s row before the crawl’s', async () => {
      const admin = await j.adminWithCrawl();
      await waitsForTheDeclined(admin, () => j.deleteMe(admin), 204);
    });
  });

  it('two persons ask with one request ID at the same moment: one asks, the other is 400', async () => {
    const admin = await j.adminWithCrawl();
    const other = await j.adminWithCrawl('Dora');
    const borut = await j.person('Borut');
    const cene = await j.person('Cene');
    const requestId = uuidV7();

    // Borut's insert is made and not committed; Cene's waits on the primary key.
    const first = await hold();
    await first.query(
      `INSERT INTO join_requests (id, crawl_id, person_id, status, asked_at)
       VALUES ($1, $2, $3, 'waiting', $4)`,
      [requestId, admin.crawlId, borut.personId, clock.now()],
    );
    const asking = sent(j.ask(cene, other.code, requestId));
    await waitForWaiting(ds, /join_requests/);
    await first.release();

    const res = await asking;
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'invalid_request' });
    expect(await j.requestRows(other.crawlId)).toEqual([]);
  });

  describe('who a call may make wait', () => {
    it('a stranger’s calls lock no requester: each is 404 while the requester’s row is held', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      const stranger = await j.person('Eva');
      const requestId = await j.asked(borut, admin);

      const requesterRow = await hold();
      await requesterRow.lockPerson(borut.personId);
      for (const call of [
        () => j.settings(stranger, admin.crawlId, { letsIn: 'members' }),
        () => j.answer(stranger, admin.crawlId, requestId, 'let-in'),
        () => j.end(stranger, admin.crawlId),
      ]) {
        const calling = sent(call());
        expect(await settlesWithin(calling, 2000)).toBe(true);
        expect((await calling).status).toBe(404);
      }
    });

    it('a plain member’s settings call locks no requester, and an admin’s name change neither', async () => {
      const admin = await j.adminWithCrawl();
      const cene = await j.person('Cene');
      await j.letIn(admin, cene);
      const borut = await j.person('Borut');
      await j.asked(borut, admin);

      const requesterRow = await hold();
      await requesterRow.lockPerson(borut.personId);
      const refused = sent(j.settings(cene, admin.crawlId, { letsIn: 'members' }));
      expect(await settlesWithin(refused, 2000)).toBe(true);
      expect((await refused).status).toBe(403);
      const named = sent(j.settings(admin, admin.crawlId, { name: 'Stag' }));
      expect(await settlesWithin(named, 2000)).toBe(true);
      expect((await named).status).toBe(200);
      // The admin's change of who lets people in does wait for the requester.
      const changing = sent(j.settings(admin, admin.crawlId, { letsIn: 'members' }));
      await waitForWaiting(ds, PERSONS);
      await requesterRow.release();
      expect((await changing).status).toBe(200);
    });

    it('an answer holds only the requester it answers, not the others who wait', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      const cene = await j.person('Cene');
      const requestId = await j.asked(borut, admin);
      await j.asked(cene, admin);

      const otherRow = await hold();
      await otherRow.lockPerson(cene.personId);
      const answering = sent(j.answer(admin, admin.crawlId, requestId, 'let-in'));
      expect(await settlesWithin(answering, 2000)).toBe(true);
      expect((await answering).status).toBe(200);
    });
  });

  it('rounds with nothing held in place: every call is answered, nothing deadlocks, the feeds have no gaps', async () => {
    const ok = (res: Response, ...statuses: number[]) =>
      expect(statuses, `${res.status} ${JSON.stringify(res.body)}`).toContain(res.status);

    for (let round = 0; round < 12; round++) {
      const admin = await j.adminWithCrawl();
      const dora = await secondAdmin(admin);
      const borut = await j.person('Borut');
      const cene = await j.person('Cene');
      const eva = await j.person('Eva');
      const borutRequest = await j.asked(borut, admin);
      const ceneRequest = await j.asked(cene, admin);
      const withEnd = round % 3 === 0;
      const withDelete = round % 3 === 1;

      const [letIn, declined, cancelled, pushed, askedLate, answeredCene, changed, last] =
        await Promise.all([
          sent(j.answer(admin, admin.crawlId, borutRequest, 'let-in')),
          sent(j.answer(dora, admin.crawlId, borutRequest, 'decline')),
          sent(j.cancel(borut, borutRequest)),
          sent(j.push(borut, [{ type: 'set-name', name: `Bor ${round}` }])),
          sent(j.ask(eva, admin.code, uuidV7())),
          sent(j.answer(dora, admin.crawlId, ceneRequest, 'let-in')),
          sent(j.settings(admin, admin.crawlId, { letsIn: round % 2 ? 'members' : 'admins' })),
          withEnd
            ? sent(j.end(dora, admin.crawlId))
            : withDelete
              ? sent(j.deleteMe(cene))
              : sent(j.cancel(cene, ceneRequest)),
        ]);

      ok(letIn!, 200, 409);
      ok(declined!, 200, 409);
      ok(cancelled!, 204);
      ok(pushed!, 200);
      ok(askedLate!, 200, 404);
      ok(answeredCene!, 200, 409);
      ok(changed!, 200, 409);
      ok(last!, 200, 204);
      // One answer at most counted for Borut's request.
      expect([letIn!.status, declined!.status].filter((s) => s === 200).length).toBeLessThan(2);

      const crawl: { ended_at: Date | null }[] = await ds.query(
        'SELECT ended_at FROM crawls WHERE id = $1',
        [admin.crawlId],
      );
      if (crawl[0]!.ended_at) expect(await j.requestRows(admin.crawlId)).toEqual([]);
      // A person is a member or has a request, never both.
      const both: unknown[] = await ds.query(
        `SELECT 1 FROM join_requests r JOIN crawl_members m
           ON m.crawl_id = r.crawl_id AND m.person_id = r.person_id`,
      );
      expect(both).toEqual([]);
      await expectFeedsGapless(admin, dora, borut, cene, eva);
      expectQuiet();
    }
  }, 60_000);
});
