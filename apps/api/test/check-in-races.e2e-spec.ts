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
 * A check-in at the same moment as something else in its crawl: the removal of its maker, the
 * end, the maker's own leave, "Delete my data" of another member, another check-in. Each race is
 * held in place: the test owns a transaction that holds the crawl's row, lets the two requests
 * run up to the lock they must wait for, and then lets go. Two requests that wait for one row get
 * it in the order they came. The push locks its person and then the crawls it names, like every
 * other transaction, so none of these may deadlock: the log must stay empty of them.
 */
describe('a check-in, at the same moment as something else', () => {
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
  // The statement that takes a crawl's row: the push's, or a call's. Not a later write to it.
  const CRAWLS = /crawls[\s\S]*FOR UPDATE/;

  /**
   * Runs two requests on the crawl so that the first takes the crawl's row before the second. The
   * first waits for the crawl's row, which the test holds. The second then runs up to its own
   * wait: for the row of a person the first holds (`'a person'`), or for the crawl's row behind
   * the first (`'the crawl'`).
   */
  async function inOrder(
    crawlId: string,
    first: () => PromiseLike<Response>,
    second: () => PromiseLike<Response>,
    secondWaitsFor: 'a person' | 'the crawl',
  ): Promise<[Response, Response]> {
    const crawl = await holdTransaction(ds);
    held.push(crawl);
    await crawl.lockCrawl(crawlId);
    const one = sent(first());
    await waitForWaiting(ds, CRAWLS, 1);
    const two = sent(second());
    if (secondWaitsFor === 'the crawl') await waitForWaiting(ds, CRAWLS, 2);
    else await waitForWaiting(ds, PERSONS, 1);
    await crawl.release();
    return Promise.all([one, two]);
  }

  function expectQuiet(): void {
    expect(warnings.filter((w) => /deadlock/i.test(w))).toEqual([]);
    expect(errors).toEqual([]);
  }

  async function member(admin: Admin, name: string): Promise<SignedIn> {
    const device = await j.person(name);
    clock.advance(30);
    await j.letIn(admin, device);
    return device;
  }

  type Result = { status: string; code?: string };
  const result = (res: Response): Result => {
    if (res.status !== 200) throw new Error(`push: ${res.status} ${JSON.stringify(res.body)}`);
    return (res.body as { results: Result[] }).results[0]!;
  };
  const makers = async (crawlId: string) =>
    (await j.checkInRows(crawlId)).map((row) => row.person_id);
  const kindsFrom = async (crawlId: string, from: number) =>
    (await j.crawlFeed(crawlId)).slice(from).map((c) => (c.record ? c.kind : `${c.kind} gone`));

  describe('against the removal of its maker', () => {
    it('the removal is first: the check-in is refused as a stranger’s, and nothing is written', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const from = (await j.crawlFeed(ana.crawlId)).length;
      const action = j.checkInAction(ana.crawlId);

      const [removed, pushed] = await inOrder(
        ana.crawlId,
        () => j.remove(ana, ana.crawlId, borut.personId),
        () => j.push(borut, [action]),
        'a person',
      );

      expect(removed.status).toBe(200);
      expect(result(pushed)).toMatchObject({ status: 'refused', code: 'not_in_crawl' });
      expect(await kindsFrom(ana.crawlId, from)).toEqual(['member gone']);
      expect(await j.checkInRows(ana.crawlId)).toEqual([]);
      expect(await j.placeRows(ana.crawlId)).toEqual([]);
      expectGapless(await j.crawlFeed(ana.crawlId));
      expectQuiet();
    });

    it('the check-in is first: it stays in the crawl, and then its maker is removed', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const from = (await j.crawlFeed(ana.crawlId)).length;

      const [pushed, removed] = await inOrder(
        ana.crawlId,
        () => j.push(borut, [j.checkInAction(ana.crawlId)]),
        () => j.remove(ana, ana.crawlId, borut.personId),
        'a person',
      );

      expect(result(pushed)).toEqual(expect.objectContaining({ status: 'accepted' }));
      expect(removed.status).toBe(200);
      expect(await kindsFrom(ana.crawlId, from)).toEqual(['place', 'check-in', 'member gone']);
      expect(await makers(ana.crawlId)).toEqual([borut.personId]);
      expect((await j.pull(borut, ana.crawlId)).crawl.status).toBe('unavailable');
      expectGapless(await j.crawlFeed(ana.crawlId));
      expectQuiet();
    });
  });

  describe('against the end', () => {
    it('the end is first: a check-in made up to that moment lands at the end, after its records', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const from = (await j.crawlFeed(ana.crawlId)).length;

      const [ended, pushed] = await inOrder(
        ana.crawlId,
        () => j.end(ana, ana.crawlId),
        () => j.push(borut, [j.checkInAction(ana.crawlId)]),
        'a person',
      );

      expect(ended.status).toBe(200);
      expect(result(pushed)).toEqual(expect.objectContaining({ status: 'accepted' }));
      expect(await kindsFrom(ana.crawlId, from)).toEqual([
        'crawl',
        'crawl-details',
        'place',
        'check-in',
      ]);
      const [{ ended_at }] = await ds.query('SELECT ended_at FROM crawls WHERE id = $1', [
        ana.crawlId,
      ]);
      expect(await j.checkInRows(ana.crawlId)).toMatchObject([{ happened_at: ended_at }]);
      expectGapless(await j.crawlFeed(ana.crawlId));
      expectQuiet();
    });

    it('the check-in is first: it is in the crawl, which then ends', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const from = (await j.crawlFeed(ana.crawlId)).length;

      const [pushed, ended] = await inOrder(
        ana.crawlId,
        () => j.push(borut, [j.checkInAction(ana.crawlId)]),
        () => j.end(ana, ana.crawlId),
        'a person',
      );

      expect(result(pushed)).toEqual(expect.objectContaining({ status: 'accepted' }));
      expect(ended.status).toBe(200);
      expect(await kindsFrom(ana.crawlId, from)).toEqual([
        'place',
        'check-in',
        'crawl',
        'crawl-details',
      ]);
      expectGapless(await j.crawlFeed(ana.crawlId));
      expectQuiet();
    });
  });

  describe('against its maker’s own leave', () => {
    it('the leave is first: the check-in made up to that moment is the crew’s, and beyond what the leaver reads', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const from = (await j.crawlFeed(ana.crawlId)).length;
      const action = j.checkInAction(ana.crawlId);

      const [left, pushed] = await inOrder(
        ana.crawlId,
        () => j.leave(borut, ana.crawlId),
        () => j.push(borut, [action]),
        'a person',
      );

      expect(left.status).toBe(200);
      expect(result(pushed)).toEqual(expect.objectContaining({ status: 'accepted' }));
      expect(await kindsFrom(ana.crawlId, from)).toEqual(['member gone', 'place', 'check-in']);
      const mine = await j.pull(borut, ana.crawlId, 0);
      expect(mine.crawl).toMatchObject({ status: 'ok', position: from + 1, more: false });
      expect(mine.text).not.toContain(action.checkInId);
      expectGapless(await j.crawlFeed(ana.crawlId));
      expectQuiet();
    });

    it('the check-in is first: it is within what the leaver keeps', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const from = (await j.crawlFeed(ana.crawlId)).length;
      const action = j.checkInAction(ana.crawlId);

      const [pushed, left] = await inOrder(
        ana.crawlId,
        () => j.push(borut, [action]),
        () => j.leave(borut, ana.crawlId),
        'a person',
      );

      expect(result(pushed)).toEqual(expect.objectContaining({ status: 'accepted' }));
      expect(left.status).toBe(200);
      expect(await kindsFrom(ana.crawlId, from)).toEqual(['place', 'check-in', 'member gone']);
      const mine = await j.pull(borut, ana.crawlId, 0);
      expect(mine.crawl).toMatchObject({ status: 'ok', position: from + 3 });
      expect(mine.text).toContain(action.checkInId);
      expectQuiet();
    });
  });

  describe('against another member', () => {
    it('two check-ins at one new place with one ID: the first makes the place, the second uses it', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const from = (await j.crawlFeed(ana.crawlId)).length;
      const place = { id: uuidV7(), name: 'Mara' };

      const [first, second] = await inOrder(
        ana.crawlId,
        () => j.push(ana, [j.checkInAction(ana.crawlId, place)]),
        () => j.push(borut, [j.checkInAction(ana.crawlId, { ...place, name: 'Mara’s' })]),
        'the crawl',
      );

      expect([result(first).status, result(second).status]).toEqual(['accepted', 'accepted']);
      expect(await kindsFrom(ana.crawlId, from)).toEqual(['place', 'check-in', 'check-in']);
      expect(await j.placeRows(ana.crawlId)).toMatchObject([{ id: place.id, name: 'Mara' }]);
      expect(await makers(ana.crawlId)).toHaveLength(2);
      expectGapless(await j.crawlFeed(ana.crawlId));
      expectQuiet();
    });

    it('two check-ins with one check-in ID: one row, and the second is refused', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const from = (await j.crawlFeed(ana.crawlId)).length;
      const checkInId = uuidV7();

      const [first, second] = await inOrder(
        ana.crawlId,
        () => j.push(ana, [j.checkInAction(ana.crawlId, {}, { checkInId })]),
        () => j.push(borut, [j.checkInAction(ana.crawlId, {}, { checkInId })]),
        'the crawl',
      );

      expect(result(first).status).toBe('accepted');
      expect(result(second)).toMatchObject({ status: 'refused', code: 'invalid_action' });
      expect(await kindsFrom(ana.crawlId, from)).toEqual(['place', 'check-in']);
      expect(await j.placeRows(ana.crawlId)).toHaveLength(1);
      expect(await makers(ana.crawlId)).toEqual([ana.personId]);
      expectQuiet();
    });

    /**
     * Two pushes into two crawls, both past their looks and stopped at the insert of a place: the
     * test holds, not committed, places with the IDs they send (in a third crawl), and takes
     * them away again before it lets go. From there the inserts settle it between the two.
     */
    async function bothAtThePlaceInsert(
      placeIds: string[],
      first: () => PromiseLike<Response>,
      second: () => PromiseLike<Response>,
    ): Promise<[Response, Response]> {
      const third = await j.adminWithCrawl('Third');
      const hold = await holdTransaction(ds);
      held.push(hold);
      for (const id of placeIds) {
        await hold.query(
          `INSERT INTO crawl_places (id, crawl_id, name, source, created_at)
           VALUES ($1, $2, 'Held', 'user', $3)`,
          [id, third.crawlId, clock.now()],
        );
      }
      const both = [sent(first()), sent(second())] as const;
      await waitForWaiting(ds, /INSERT INTO crawl_places/, 2);
      await hold.query('DELETE FROM crawl_places WHERE id = ANY($1::uuid[])', [placeIds]);
      await hold.release();
      return Promise.all(both);
    }

    it('one check-in ID sent into two crawls at the same moment: one check-in, and the other crawl keeps nothing of it', async () => {
      const ana = await j.adminWithCrawl('Ana');
      const dora = await j.adminWithCrawl('Dora');
      const checkInId = uuidV7();
      const actions = [ana, dora].map((one) => j.checkInAction(one.crawlId, {}, { checkInId }));
      const placeIds = actions.map((action) => (action.place as { id: string }).id);

      const answers = await bothAtThePlaceInsert(
        placeIds,
        () => j.push(ana, [actions[0]!]),
        () => j.push(dora, [actions[1]!]),
      );

      expect(answers.map((res) => res.status)).toEqual([200, 200]);
      const won = answers.map((res) => result(res).status === 'accepted');
      expect([...won].sort()).toEqual([false, true]);
      const [winner, loser] = won[0] ? [ana, dora] : [dora, ana];
      expect(result(answers[won[0] ? 1 : 0]!)).toMatchObject({ code: 'invalid_action' });
      expect(await j.checkInRows(winner.crawlId)).toMatchObject([{ id: checkInId }]);
      expect(await j.placeRows(winner.crawlId)).toHaveLength(1);
      // Not the place that came with it either.
      expect(await j.checkInRows(loser.crawlId)).toEqual([]);
      expect(await j.placeRows(loser.crawlId)).toEqual([]);
      expect(await kindsFrom(loser.crawlId, 3)).toEqual([]);
      expectQuiet();
    });

    it('one place ID sent into two crawls at the same moment: the place is one crawl’s, and the other’s check-in is refused', async () => {
      const ana = await j.adminWithCrawl('Ana');
      const dora = await j.adminWithCrawl('Dora');
      const placeId = uuidV7();

      const answers = await bothAtThePlaceInsert(
        [placeId],
        () => j.push(ana, [j.checkInAction(ana.crawlId, { id: placeId, name: 'Ana’s' })]),
        () => j.push(dora, [j.checkInAction(dora.crawlId, { id: placeId, name: 'Dora’s' })]),
      );

      expect(answers.map((res) => res.status)).toEqual([200, 200]);
      const won = answers.map((res) => result(res).status === 'accepted');
      expect([...won].sort()).toEqual([false, true]);
      const [winner, loser] = won[0] ? [ana, dora] : [dora, ana];
      expect(result(answers[won[0] ? 1 : 0]!)).toMatchObject({ code: 'invalid_action' });
      expect(await j.placeRows(winner.crawlId)).toMatchObject([
        { id: placeId, name: winner === ana ? 'Ana’s' : 'Dora’s' },
      ]);
      expect(await j.checkInRows(winner.crawlId)).toHaveLength(1);
      expect(await j.placeRows(loser.crawlId)).toEqual([]);
      expect(await j.checkInRows(loser.crawlId)).toEqual([]);
      expect(await kindsFrom(loser.crawlId, 3)).toEqual([]);
      expectQuiet();
    });

    it('a late check-in into an ended crawl against “Delete my data” of another member: both are written, in either order', async () => {
      for (const deletionFirst of [true, false]) {
        await ds.query('TRUNCATE persons, crawls CASCADE');
        const ana = await j.adminWithCrawl('Ana');
        const borut = await member(ana, 'Borut');
        const cene = await member(ana, 'Cene');
        await j.checkedIn(cene, ana.crawlId);
        clock.advance(60);
        const madeAt = clock.now().toISOString();
        clock.advance(60);
        expect((await j.end(ana, ana.crawlId)).status).toBe(200);
        const from = (await j.crawlFeed(ana.crawlId)).length;
        const late = () =>
          j.push(borut, [j.checkInAction(ana.crawlId, {}, { happenedAt: madeAt })]);
        const deletion = () => j.deleteMe(cene);

        // Neither holds a person the other needs: both wait for the crawl's row.
        const [one, two] = await inOrder(
          ana.crawlId,
          deletionFirst ? deletion : late,
          deletionFirst ? late : deletion,
          'the crawl',
        );

        const [deleted, pushed] = deletionFirst ? [one, two] : [two, one];
        expect(deleted.status).toBe(204);
        expect(result(pushed).status).toBe('accepted');
        const mine = ['place', 'check-in'];
        const theirs = ['check-in', 'member gone'];
        expect(await kindsFrom(ana.crawlId, from)).toEqual(
          deletionFirst ? [...theirs, ...mine] : [...mine, ...theirs],
        );
        expect(await makers(ana.crawlId)).toEqual([null, borut.personId]);
        expectGapless(await j.crawlFeed(ana.crawlId));
        expectQuiet();
      }
    });
  });

  describe('which crawls a push waits for', () => {
    /** The push's own lock statement: the crawls it takes before its first action. */
    const PUSH_LOCK = /ORDER BY c\.id FOR UPDATE OF c/;

    /**
     * Sends the push while the test holds the crawl's row, and says whether it was answered
     * meanwhile. With `waits`, it must stop at the push's lock statement, before any action is
     * looked at: a later statement of the handler would wait for the row too.
     */
    async function answeredWhileHeld(
      crawlId: string,
      push: () => PromiseLike<Response>,
      waits: boolean,
    ) {
      const crawl = await holdTransaction(ds);
      held.push(crawl);
      await crawl.lockCrawl(crawlId);
      const pushed = sent(push());
      if (waits) await waitForWaiting(ds, PUSH_LOCK, 1);
      const answered = await settlesWithin(pushed, waits ? 100 : 2000);
      await crawl.release();
      return { answered, res: await pushed };
    }

    it('a member’s late check-in into a crawl that has ended waits for that crawl’s row', async () => {
      const ana = await j.adminWithCrawl();
      const madeAt = clock.now().toISOString();
      clock.advance(60);
      expect((await j.end(ana, ana.crawlId)).status).toBe(200);

      const { answered, res } = await answeredWhileHeld(
        ana.crawlId,
        () => j.push(ana, [j.checkInAction(ana.crawlId, {}, { happenedAt: madeAt })]),
        true,
      );

      expect(answered).toBe(false);
      expect(result(res).status).toBe('accepted');
      expectQuiet();
    });

    it('so does the late check-in of someone who left, into a crawl that is on', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const madeAt = clock.now().toISOString();
      clock.advance(60);
      expect((await j.leave(borut, ana.crawlId)).status).toBe(200);

      const { answered, res } = await answeredWhileHeld(
        ana.crawlId,
        () => j.push(borut, [j.checkInAction(ana.crawlId, {}, { happenedAt: madeAt })]),
        true,
      );

      expect(answered).toBe(false);
      expect(result(res).status).toBe('accepted');
      expectQuiet();
    });

    it('a stranger, a removed member and a declined person do not: their push is answered while the row is held', async () => {
      const ana = await j.adminWithCrawl();
      const stranger = await j.person('Stranger');
      const removed = await member(ana, 'Removed');
      await j.removed(ana, ana.crawlId, removed);
      const declined = await j.person('Declined');
      const requestId = await j.asked(declined, ana);
      expect((await j.answer(ana, ana.crawlId, requestId, 'decline')).status).toBe(200);

      for (const device of [stranger, removed, declined]) {
        const { answered, res } = await answeredWhileHeld(
          ana.crawlId,
          () => j.push(device, [j.checkInAction(ana.crawlId)]),
          false,
        );
        expect(answered).toBe(true);
        expect(result(res)).toMatchObject({ status: 'refused', code: 'not_in_crawl' });
      }
      expectQuiet();
    });

    it('a push that names an ended crawl of the person’s and is in one that is on locks both in ascending ID', async () => {
      // Two people in the same two crawls, each pushing into both, crossed: without one order
      // for the locks this is the deadlock.
      const ana = await j.adminWithCrawl('Ana');
      const borut = await member(ana, 'Borut');
      const madeAt = clock.now().toISOString();
      clock.advance(60);
      expect((await j.end(ana, ana.crawlId)).status).toBe(200);
      const second = uuidV7();
      await j.accepted(await j.push(ana, [{ type: 'start-crawl', crawlId: second }]));
      const [{ invite_code: code }] = await ds.query(
        'SELECT invite_code FROM crawls WHERE id = $1',
        [second],
      );
      await j.letIn({ ...ana, crawlId: second, code }, borut);
      const into = (crawlId: string, more = {}) => j.checkInAction(crawlId, {}, more);
      const old = { happenedAt: madeAt };

      const [one, two] = await inOrder(
        [ana.crawlId, second].sort()[0]!,
        () => j.push(ana, [into(second), into(ana.crawlId, old)]),
        () => j.push(borut, [into(ana.crawlId, old), into(second)]),
        'the crawl',
      );

      for (const res of [one, two]) {
        const all = (res.body as { results: Result[] }).results;
        expect(all.map((each) => each.status)).toEqual(['accepted', 'accepted']);
      }
      expect(await makers(ana.crawlId)).toHaveLength(2);
      expect(await makers(second)).toHaveLength(2);
      expectGapless(await j.crawlFeed(ana.crawlId));
      expectGapless(await j.crawlFeed(second));
      expectQuiet();
    });
  });
});
