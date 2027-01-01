import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import type { DataSource } from 'typeorm';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import { uuidV7 } from './support/device.js';
import { type Admin, type SignedIn, expectGapless, joining } from './support/joining.js';
import { type HeldTransaction, holdTransaction, waitForWaiting } from './support/locks.js';

/**
 * Leaving against End, another member's leaving, "Delete my data", a let-in, an ask and the
 * leaver's own push. Each race is held in place: the test owns a transaction that holds a row,
 * lets the two calls run up to the lock they must wait for, and then lets go. Two calls that wait
 * for one row get it in the order they came. Every transaction locks persons in ascending ID and
 * then crawls, so none of these may deadlock: the log must stay empty of them.
 */
describe('leaving, at the same moment as something else', () => {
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

  async function member(admin: Admin, name: string): Promise<SignedIn> {
    const device = await j.person(name);
    clock.advance(60);
    await j.letIn(admin, device);
    return device;
  }

  const makeAdmin = (admin: Admin, device: SignedIn) =>
    ds.query('UPDATE crawl_members SET is_admin = true WHERE crawl_id = $1 AND person_id = $2', [
      admin.crawlId,
      device.personId,
    ]);

  const crawlRow = async (crawlId: string) =>
    (await ds.query('SELECT ended_at, feed_seq FROM crawls WHERE id = $1', [crawlId]))[0] as
      { ended_at: Date | null; feed_seq: string } | undefined;
  const whoLeft = async (crawlId: string): Promise<string[]> =>
    (
      await ds.query<{ person_id: string }[]>(
        `SELECT person_id FROM crawl_past_members WHERE crawl_id = $1 AND how = 'left'`,
        [crawlId],
      )
    ).map((row) => row.person_id);

  /** The person's own records of the crawl, as [leftAt set, endedAt set] pairs. */
  const myCrawlRecords = async (device: SignedIn, crawlId: string) =>
    (await j.personFeed(device))
      .filter((c) => c.kind === 'crawl' && c.record_id === crawlId && c.record)
      .map((c) => [c.record!.leftAt != null, c.record!.endedAt != null]);

  async function expectFeedsGapless(admin: Admin, ...devices: SignedIn[]): Promise<void> {
    if (await crawlRow(admin.crawlId)) expectGapless(await j.crawlFeed(admin.crawlId));
    for (const device of devices) {
      if ((await ds.query('SELECT 1 FROM persons WHERE id = $1', [device.personId])).length > 0) {
        expectGapless(await j.personFeed(device));
      }
    }
  }

  /** What the person reads of the crawl's feed: its numbers, and the position answered. */
  async function reads(device: SignedIn, crawlId: string) {
    const { crawl } = await j.pull(device, crawlId);
    if (crawl.status !== 'ok') return crawl.status;
    return { seqs: crawl.changes.map((c) => c.seq), position: crawl.position };
  }
  const upTo = (n: number) => ({
    seqs: Array.from({ length: n }, (_, i) => i + 1),
    position: n,
  });

  describe('against End by an admin', () => {
    it('the leave is first: the leaver left, and is then told the end with their leaving time', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');

      const crawl = await hold();
      await crawl.lockCrawl(ana.crawlId);
      const leaving = sent(j.leave(borut, ana.crawlId));
      await waitForWaiting(ds, CRAWLS);
      const ending = sent(j.end(ana, ana.crawlId));
      await waitForWaiting(ds, PERSONS);
      await crawl.release();

      const [leftRes, ended] = await Promise.all([leaving, ending]);
      expect(leftRes.status).toBe(200);
      expect(leftRes.body).toMatchObject({ crawl: { endedAt: null } });
      expect(ended.status).toBe(200);
      expect(await whoLeft(ana.crawlId)).toEqual([borut.personId]);
      expect(await j.members(ana.crawlId)).toEqual([{ person_id: ana.personId, is_admin: true }]);
      expect(await myCrawlRecords(borut, ana.crawlId)).toEqual([
        [false, false],
        [true, false],
        [true, true],
      ]);
      expect(await reads(borut, ana.crawlId)).toEqual(
        upTo(Number((await crawlRow(ana.crawlId))!.feed_seq)),
      );
      await expectFeedsGapless(ana, ana, borut);
      expectQuiet();
    });

    it('the End is first: the leave is 409 crawl_ended, and the member stays a member', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');

      const crawl = await hold();
      await crawl.lockCrawl(ana.crawlId);
      const ending = sent(j.end(ana, ana.crawlId));
      await waitForWaiting(ds, CRAWLS);
      const leaving = sent(j.leave(borut, ana.crawlId));
      await waitForWaiting(ds, PERSONS);
      await crawl.release();

      const [leftRes, ended] = await Promise.all([leaving, ending]);
      expect(ended.status).toBe(200);
      expect(leftRes.status).toBe(409);
      expect(leftRes.body).toMatchObject({ code: 'crawl_ended' });
      expect(await whoLeft(ana.crawlId)).toEqual([]);
      expect(await j.members(ana.crawlId)).toHaveLength(2);
      expect(await myCrawlRecords(borut, ana.crawlId)).toEqual([
        [false, false],
        [false, true],
      ]);
      await expectFeedsGapless(ana, ana, borut);
      expectQuiet();
    });
  });

  describe('against another member leaving', () => {
    it('the last two members leave at once: the crawl ends once, and both keep it', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const waiting = await j.person('Waiting');
      await j.asked(waiting, ana);

      const crawl = await hold();
      await crawl.lockCrawl(ana.crawlId);
      const first = sent(j.leave(ana, ana.crawlId));
      await waitForWaiting(ds, CRAWLS, 1);
      const second = sent(j.leave(borut, ana.crawlId));
      await waitForWaiting(ds, CRAWLS, 2);
      await crawl.release();

      const [a, b] = await Promise.all([first, second]);
      expect(a.status).toBe(200);
      expect(b.status).toBe(200);
      // The first left a crawl that was on; the second was the last one, and it ended with them.
      expect(a.body).toMatchObject({ crawl: { endedAt: null, leftAt: expect.any(String) } });
      expect(b.body).toMatchObject({
        crawl: { endedAt: expect.any(String), leftAt: expect.any(String) },
      });
      expect(await j.members(ana.crawlId)).toEqual([]);
      expect((await whoLeft(ana.crawlId)).sort()).toEqual([ana.personId, borut.personId].sort());
      const row = (await crawlRow(ana.crawlId))!;
      expect(row.ended_at).not.toBeNull();
      const feed = await j.crawlFeed(ana.crawlId);
      expect(feed.filter((c) => c.kind === 'crawl' && c.record?.endedAt != null)).toHaveLength(1);
      // The role passed to the second while they were still in.
      expect(feed.filter((c) => c.kind === 'member').slice(-3)).toMatchObject([
        { record_id: ana.personId, record: null },
        { record_id: borut.personId, record: { isAdmin: true } },
        { record_id: borut.personId, record: null },
      ]);
      expect(await myCrawlRecords(ana, ana.crawlId)).toEqual([
        [false, false],
        [true, false],
        [true, true],
      ]);
      expect(await myCrawlRecords(borut, ana.crawlId)).toEqual([
        [false, false],
        [true, true],
      ]);
      // Nobody waits for ever.
      expect(await j.requestRows(ana.crawlId)).toEqual([]);
      expect((await j.personFeed(waiting)).at(-1)).toMatchObject({
        kind: 'join-request',
        record: { status: 'ended' },
      });
      for (const one of [ana, borut]) {
        expect(await reads(one, ana.crawlId)).toEqual(upTo(Number(row.feed_seq)));
      }
      await expectFeedsGapless(ana, ana, borut, waiting);
      expectQuiet();
    });

    it('the last two admins leave at once: the role passes on once, to the member who stays', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const cene = await member(ana, 'Cene');
      await makeAdmin(ana, borut);
      const before = (await j.crawlFeed(ana.crawlId)).length;

      const crawl = await hold();
      await crawl.lockCrawl(ana.crawlId);
      const first = sent(j.leave(ana, ana.crawlId));
      await waitForWaiting(ds, CRAWLS, 1);
      const second = sent(j.leave(borut, ana.crawlId));
      await waitForWaiting(ds, CRAWLS, 2);
      await crawl.release();

      const [a, b] = await Promise.all([first, second]);
      expect(a.status).toBe(200);
      expect(b.status).toBe(200);
      expect(await j.members(ana.crawlId)).toEqual([{ person_id: cene.personId, is_admin: true }]);
      expect((await j.crawlFeed(ana.crawlId)).slice(before)).toMatchObject([
        { kind: 'member', record_id: ana.personId, record: null },
        { kind: 'member', record_id: borut.personId, record: null },
        { kind: 'member', record_id: cene.personId, record: { isAdmin: true } },
      ]);
      expect((await crawlRow(ana.crawlId))!.ended_at).toBeNull();
      // Each reads up to their own going: the first not the second's, nor the role passing on.
      expect(await reads(ana, ana.crawlId)).toEqual(upTo(before + 1));
      expect(await reads(borut, ana.crawlId)).toEqual(upTo(before + 3));
      await expectFeedsGapless(ana, ana, borut, cene);
      expectQuiet();
    });
  });

  describe('against "Delete my data" of the other member', () => {
    it('the leave is first: the one who deletes is then the last member, so the crawl ends and the leaver keeps it', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');

      const crawl = await hold();
      await crawl.lockCrawl(ana.crawlId);
      const leaving = sent(j.leave(borut, ana.crawlId));
      await waitForWaiting(ds, CRAWLS, 1);
      const deleting = sent(j.deleteMe(ana));
      await waitForWaiting(ds, CRAWLS, 2);
      await crawl.release();

      const [leftRes, deleted] = await Promise.all([leaving, deleting]);
      expect(leftRes.status).toBe(200);
      expect(deleted.status).toBe(204);
      expect(await ds.query('SELECT 1 FROM persons WHERE id = $1', [ana.personId])).toEqual([]);
      const row = (await crawlRow(ana.crawlId))!;
      expect(row.ended_at).not.toBeNull();
      expect(await j.members(ana.crawlId)).toEqual([]);
      expect(await whoLeft(ana.crawlId)).toEqual([borut.personId]);
      expect(await myCrawlRecords(borut, ana.crawlId)).toEqual([
        [false, false],
        [true, false],
        [true, true],
      ]);
      expect(await reads(borut, ana.crawlId)).toEqual(upTo(Number(row.feed_seq)));
      await expectFeedsGapless(ana, borut);
      expectQuiet();
    });

    it('the delete is first: the role passes to the leaver, who then leaves as the last member', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const before = (await j.crawlFeed(ana.crawlId)).length;

      const crawl = await hold();
      await crawl.lockCrawl(ana.crawlId);
      const deleting = sent(j.deleteMe(ana));
      await waitForWaiting(ds, CRAWLS, 1);
      const leaving = sent(j.leave(borut, ana.crawlId));
      await waitForWaiting(ds, CRAWLS, 2);
      await crawl.release();

      const [leftRes, deleted] = await Promise.all([leaving, deleting]);
      expect(deleted.status).toBe(204);
      expect(leftRes.status).toBe(200);
      expect(leftRes.body).toMatchObject({ crawl: { endedAt: expect.any(String) } });
      expect((await j.crawlFeed(ana.crawlId)).slice(before).map((c) => c.kind)).toEqual([
        'member',
        'member',
        'crawl-details',
        'member',
        'crawl',
        'crawl-details',
      ]);
      expect(await whoLeft(ana.crawlId)).toEqual([borut.personId]);
      expect(await myCrawlRecords(borut, ana.crawlId)).toEqual([
        [false, false],
        [true, true],
      ]);
      await expectFeedsGapless(ana, borut);
      expectQuiet();
    });
  });

  describe('against a let-in', () => {
    it('the leave is first: the member is gone, and the new one is let in', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const xena = await j.person('Xena');
      const requestId = await j.asked(xena, ana);
      const before = (await j.crawlFeed(ana.crawlId)).length;

      const crawl = await hold();
      await crawl.lockCrawl(ana.crawlId);
      const leaving = sent(j.leave(borut, ana.crawlId));
      await waitForWaiting(ds, CRAWLS, 1);
      const answering = sent(j.answer(ana, ana.crawlId, requestId, 'let-in'));
      await waitForWaiting(ds, CRAWLS, 2);
      await crawl.release();

      const [leftRes, answered] = await Promise.all([leaving, answering]);
      expect(leftRes.status).toBe(200);
      expect(answered.status).toBe(200);
      expect((await j.members(ana.crawlId)).map((m) => m.person_id)).toEqual([
        ana.personId,
        xena.personId,
      ]);
      expect((await j.crawlFeed(ana.crawlId)).slice(before)).toMatchObject([
        { kind: 'member', record_id: borut.personId, record: null },
        { kind: 'member', record_id: xena.personId, record: { name: 'Xena' } },
        { kind: 'join-request', record_id: requestId, record: null },
      ]);
      // The leaver reads their own going, and not who came after.
      expect(await reads(borut, ana.crawlId)).toEqual(upTo(before + 1));
      await expectFeedsGapless(ana, ana, borut, xena);
      expectQuiet();
    });

    it('the let-in is first: the leaver has read the new member, and nothing after their going', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const xena = await j.person('Xena');
      const requestId = await j.asked(xena, ana);
      const before = (await j.crawlFeed(ana.crawlId)).length;

      const crawl = await hold();
      await crawl.lockCrawl(ana.crawlId);
      const answering = sent(j.answer(ana, ana.crawlId, requestId, 'let-in'));
      await waitForWaiting(ds, CRAWLS, 1);
      const leaving = sent(j.leave(borut, ana.crawlId));
      await waitForWaiting(ds, CRAWLS, 2);
      await crawl.release();

      const [leftRes, answered] = await Promise.all([leaving, answering]);
      expect(answered.status).toBe(200);
      expect(leftRes.status).toBe(200);
      expect((await j.crawlFeed(ana.crawlId)).slice(before)).toMatchObject([
        { kind: 'member', record_id: xena.personId },
        { kind: 'join-request', record_id: requestId, record: null },
        { kind: 'member', record_id: borut.personId, record: null },
      ]);
      expect((await j.settings(ana, ana.crawlId, { name: 'After' })).status).toBe(200);
      expect(await reads(borut, ana.crawlId)).toEqual(upTo(before + 3));
      await expectFeedsGapless(ana, ana, borut, xena);
      expectQuiet();
    });
  });

  describe('the last member leaves, against someone who asks to join', () => {
    it('the ask is first: the leave starts over with the asker held, and the request ends with the crawl', async () => {
      const ana = await j.adminWithCrawl();
      const xena = await j.person('Xena');

      const crawl = await hold();
      await crawl.lockCrawl(ana.crawlId);
      const asking = sent(j.ask(xena, ana.code));
      await waitForWaiting(ds, CRAWLS, 1);
      const leaving = sent(j.leave(ana, ana.crawlId));
      await waitForWaiting(ds, CRAWLS, 2);
      await crawl.release();

      const [askedRes, leftRes] = await Promise.all([asking, leaving]);
      expect(askedRes.status).toBe(200);
      expect(leftRes.status).toBe(200);
      expect(leftRes.body).toMatchObject({ crawl: { endedAt: expect.any(String) } });
      expect(await j.requestRows(ana.crawlId)).toEqual([]);
      expect(
        (await j.personFeed(xena))
          .filter((c) => c.kind === 'join-request')
          .map((c) => c.record?.status),
      ).toEqual(['waiting', 'ended']);
      await expectFeedsGapless(ana, ana, xena);
      expectQuiet();
    });

    it('the leave is first: the code is dead, and the asker has nothing', async () => {
      const ana = await j.adminWithCrawl();
      const xena = await j.person('Xena');
      const xenaBefore = await j.personFeed(xena);

      const crawl = await hold();
      await crawl.lockCrawl(ana.crawlId);
      const leaving = sent(j.leave(ana, ana.crawlId));
      await waitForWaiting(ds, CRAWLS, 1);
      const asking = sent(j.ask(xena, ana.code));
      await waitForWaiting(ds, CRAWLS, 2);
      await crawl.release();

      const [askedRes, leftRes] = await Promise.all([asking, leaving]);
      expect(leftRes.status).toBe(200);
      expect(askedRes.status).toBe(404);
      expect(askedRes.body).toMatchObject({ code: 'invite_not_found' });
      expect(await j.personFeed(xena)).toEqual(xenaBefore);
      await expectFeedsGapless(ana, ana, xena);
      expectQuiet();
    });
  });

  describe('against a push of the leaver’s own outbox', () => {
    const outbox = (device: SignedIn) =>
      j.push(device, [
        { type: 'set-name', name: 'Borut Anew' },
        { type: 'start-crawl', crawlId: uuidV7() },
      ]);

    it('the push is first: the new name reaches the crawl, the start is refused, then they leave', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const before = (await j.crawlFeed(ana.crawlId)).length;

      const person = await hold();
      await person.lockPerson(borut.personId);
      const pushing = sent(outbox(borut));
      await waitForWaiting(ds, PERSONS, 1);
      const leaving = sent(j.leave(borut, ana.crawlId));
      await waitForWaiting(ds, PERSONS, 2);
      await person.release();

      const [pushed, leftRes] = await Promise.all([pushing, leaving]);
      expect(leftRes.status).toBe(200);
      expect(pushed.status).toBe(200);
      expect(pushed.body.results).toMatchObject([
        { status: 'accepted' },
        { status: 'refused', code: 'already_in_crawl' },
      ]);
      expect((await j.crawlFeed(ana.crawlId)).slice(before)).toMatchObject([
        { kind: 'member', record_id: borut.personId, record: { name: 'Borut Anew' } },
        { kind: 'member', record_id: borut.personId, record: null },
      ]);
      await expectFeedsGapless(ana, ana, borut);
      expectQuiet();
    });

    it('the leave is first: the crawl never hears the new name, and the start is accepted', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const before = (await j.crawlFeed(ana.crawlId)).length;

      const person = await hold();
      await person.lockPerson(borut.personId);
      const leaving = sent(j.leave(borut, ana.crawlId));
      await waitForWaiting(ds, PERSONS, 1);
      const pushing = sent(outbox(borut));
      await waitForWaiting(ds, PERSONS, 2);
      await person.release();

      const [pushed, leftRes] = await Promise.all([pushing, leaving]);
      expect(leftRes.status).toBe(200);
      expect(pushed.status).toBe(200);
      expect(pushed.body.results).toMatchObject([{ status: 'accepted' }, { status: 'accepted' }]);
      const after = (await j.crawlFeed(ana.crawlId)).slice(before);
      expect(after).toMatchObject([{ kind: 'member', record_id: borut.personId, record: null }]);
      expect(JSON.stringify(after)).not.toContain('Borut Anew');
      await expectFeedsGapless(ana, ana, borut);
      expectQuiet();
    });
  });

  describe('the last member’s going holds everyone the end writes to', () => {
    /** The call waits for the other person's row, and holds no crawl while it does. */
    async function waitsFor(
      ana: Admin,
      other: SignedIn,
      call: () => PromiseLike<Response>,
      status: number,
    ): Promise<void> {
      const row = await hold();
      await row.lockPerson(other.personId);
      const calling = sent(call());
      await waitForWaiting(ds, PERSONS);
      expect(
        await ds.query('SELECT id FROM crawls WHERE id = $1 FOR UPDATE SKIP LOCKED', [ana.crawlId]),
      ).toHaveLength(1);
      await row.release();
      expect((await calling).status).toBe(status);
      expectQuiet();
    }

    it('a leave takes the row of someone who left before the crawl’s', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      expect((await j.leave(borut, ana.crawlId)).status).toBe(200);

      await waitsFor(ana, borut, () => j.leave(ana, ana.crawlId), 200);
      expect(await myCrawlRecords(borut, ana.crawlId)).toEqual([
        [false, false],
        [true, false],
        [true, true],
      ]);
      await expectFeedsGapless(ana, ana, borut);
    });

    it('a leave takes the row of someone who waits to be let in before the crawl’s', async () => {
      const ana = await j.adminWithCrawl();
      const cene = await j.person('Cene');
      await j.asked(cene, ana);

      await waitsFor(ana, cene, () => j.leave(ana, ana.crawlId), 200);
      expect((await j.personFeed(cene)).at(-1)).toMatchObject({
        kind: 'join-request',
        record: { status: 'ended' },
      });
      await expectFeedsGapless(ana, ana, cene);
    });

    it('"Delete my data" takes the row of someone who left before the crawl’s', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      expect((await j.leave(borut, ana.crawlId)).status).toBe(200);

      await waitsFor(ana, borut, () => j.deleteMe(ana), 204);
      expect((await crawlRow(ana.crawlId))?.ended_at).not.toBeNull();
      expect(await myCrawlRecords(borut, ana.crawlId)).toEqual([
        [false, false],
        [true, false],
        [true, true],
      ]);
      await expectFeedsGapless(ana, borut);
    });

    it('a leave while others remain holds nobody else: it is answered while a leaver’s row is held', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const cene = await member(ana, 'Cene');
      expect((await j.leave(borut, ana.crawlId)).status).toBe(200);

      const row = await hold();
      await row.lockPerson(borut.personId);
      expect((await j.leave(cene, ana.crawlId)).status).toBe(200);
      await row.release();
      expectQuiet();
    });
  });
});
