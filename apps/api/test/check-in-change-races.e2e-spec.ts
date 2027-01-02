import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import type { DataSource } from 'typeorm';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import { uuidV7 } from './support/device.js';
import { type Admin, type SignedIn, expectGapless, joining } from './support/joining.js';
import { type HeldTransaction, holdTransaction, waitForWaiting } from './support/locks.js';

/**
 * An undo or a change of venue at the same moment as something else in its crawl: a check-in
 * that arrives late into the same stop, the other of the two calls, the same call twice. Each
 * race is held in place, as in `check-in-races.e2e-spec.ts`: the test holds the crawl's row, lets
 * the two requests run up to it, and lets go; they get the row in the order they came. Both calls
 * judge everything under the crawl's lock (whether the check-in is there, which stop it is in and
 * who is that stop's first), so the one that comes second sees what the first one did. None may
 * deadlock: the log must stay empty of them.
 */
describe('an undo or a change of venue, at the same moment as something else', () => {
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
  // The statement that takes a crawl's row: the push's, or a call's. Not a later write to it.
  const CRAWLS = /crawls[\s\S]*FOR UPDATE/;

  /**
   * Runs two requests of two persons on the crawl so that the first takes the crawl's row before
   * the second: both wait for the row, which the test holds, in the order they came.
   */
  async function inOrder(
    crawlId: string,
    first: () => PromiseLike<Response>,
    second: () => PromiseLike<Response>,
  ): Promise<[Response, Response]> {
    const crawl = await holdTransaction(ds);
    held.push(crawl);
    await crawl.lockCrawl(crawlId);
    const one = sent(first());
    await waitForWaiting(ds, CRAWLS, 1);
    const two = sent(second());
    await waitForWaiting(ds, CRAWLS, 2);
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
  const accepted = (res: Response) => {
    expect(res.status).toBe(200);
    expect(res.body.results[0]).toMatchObject({ status: 'accepted' });
  };
  const kindsFrom = async (crawlId: string, from: number) =>
    (await j.crawlFeed(crawlId)).slice(from).map((c) => (c.record ? c.kind : `${c.kind} gone`));

  /**
   * Dora's crawl with Ana and Borut as plain members. Ana checked in at "Pri Mari" a minute ago,
   * and Borut holds a check-in at the same place that he made ten seconds before hers and has
   * not sent: when it arrives, it is the stop's first.
   */
  async function aStopAndALateCheckIn() {
    const dora = await j.adminWithCrawl('Dora');
    const ana = await member(dora, 'Ana');
    const borut = await member(dora, 'Borut');
    const crawlId = dora.crawlId;
    clock.advance(600);
    const anas = await j.checkedIn(ana, crawlId, { name: 'Pri Mari' });
    const mara = (anas.place as { id: string }).id;
    const madeAt = new Date(clock.now().getTime() - 10_000).toISOString();
    clock.advance(60);
    const late = j.checkInAction(crawlId, { id: mara }, { happenedAt: madeAt });
    const from = (await j.crawlFeed(crawlId)).length;
    return { dora, ana, borut, crawlId, anas, mara, late, from };
  }

  describe('an undo against a late check-in into the same stop', () => {
    it('the undo is first: the stop is the late check-in’s alone', async () => {
      const { ana, borut, crawlId, anas, late, from } = await aStopAndALateCheckIn();

      const [undone, pushed] = await inOrder(
        crawlId,
        () => j.undo(ana, crawlId, anas.checkInId),
        () => j.push(borut, [late]),
      );

      expect(undone.status).toBe(200);
      accepted(pushed);
      expect(await kindsFrom(crawlId, from)).toEqual(['check-in gone', 'check-in']);
      expect(await j.stops(crawlId)).toEqual([{ place: 'Pri Mari', by: ['Borut'] }]);
      expectGapless(await j.crawlFeed(crawlId));
      expectQuiet();
    });

    it('the check-in is first: the same stop, and the feed says it in the other order', async () => {
      const { ana, borut, crawlId, anas, late, from } = await aStopAndALateCheckIn();

      const [pushed, undone] = await inOrder(
        crawlId,
        () => j.push(borut, [late]),
        () => j.undo(ana, crawlId, anas.checkInId),
      );

      accepted(pushed);
      expect(undone.status).toBe(200);
      expect(await kindsFrom(crawlId, from)).toEqual(['check-in', 'check-in gone']);
      expect(await j.stops(crawlId)).toEqual([{ place: 'Pri Mari', by: ['Borut'] }]);
      expectGapless(await j.crawlFeed(crawlId));
      expectQuiet();
    });
  });

  describe('a change of venue against a late check-in that lands first in the stop', () => {
    it('the check-in is first: the stop is no longer its old maker’s to move, and nothing moves', async () => {
      const { ana, borut, crawlId, anas, late, from } = await aStopAndALateCheckIn();

      const [pushed, changed] = await inOrder(
        crawlId,
        () => j.push(borut, [late]),
        () => j.changeVenue(ana, crawlId, anas.checkInId, { name: 'Klet' }),
      );

      accepted(pushed);
      expect(changed.status).toBe(403);
      expect(changed.body).toMatchObject({ code: 'not_yours' });
      expect(await kindsFrom(crawlId, from)).toEqual(['check-in']);
      expect(await j.stops(crawlId)).toEqual([{ place: 'Pri Mari', by: ['Borut', 'Ana'] }]);
      expectQuiet();
    });

    it('the change is first: her stop moves, and the late check-in is a stop of its own before it', async () => {
      const { ana, borut, crawlId, anas, late, from } = await aStopAndALateCheckIn();

      const [changed, pushed] = await inOrder(
        crawlId,
        () => j.changeVenue(ana, crawlId, anas.checkInId, { name: 'Klet' }),
        () => j.push(borut, [late]),
      );

      expect(changed.status).toBe(200);
      accepted(pushed);
      expect(await kindsFrom(crawlId, from)).toEqual(['place', 'check-in', 'check-in']);
      expect(await j.stops(crawlId)).toEqual([
        { place: 'Pri Mari', by: ['Borut'] },
        { place: 'Klet', by: ['Ana'] },
      ]);
      expectGapless(await j.crawlFeed(crawlId));
      expectQuiet();
    });

    it('an admin’s change and the late check-in: all of the stop as it is then moves', async () => {
      const { dora, borut, crawlId, anas, late } = await aStopAndALateCheckIn();

      const [pushed, changed] = await inOrder(
        crawlId,
        () => j.push(borut, [late]),
        () => j.changeVenue(dora, crawlId, anas.checkInId, { name: 'Klet' }),
      );

      accepted(pushed);
      expect(changed.status).toBe(200);
      expect(await j.stops(crawlId)).toEqual([{ place: 'Klet', by: ['Borut', 'Ana'] }]);
      expectQuiet();
    });
  });

  describe('an undo against a change of venue of the same stop', () => {
    async function aStopOfTwo() {
      const all = await aStopAndALateCheckIn();
      // Borut's is sent too, but made after Ana's: she is the first of the stop of two.
      const boruts = await j.checkedIn(all.borut, all.crawlId, { id: all.mara });
      clock.advance(60);
      return { ...all, boruts, from: (await j.crawlFeed(all.crawlId)).length };
    }

    it('the undo of the stop’s first check-in is first: the change is judged by the stop that is left', async () => {
      const { dora, ana, crawlId, anas, boruts, from } = await aStopOfTwo();

      // Ana names the stop by Borut's check-in. Hers was its first; once it is undone, she has
      // nothing in it.
      const [undone, changed] = await inOrder(
        crawlId,
        () => j.undo(dora, crawlId, anas.checkInId),
        () => j.changeVenue(ana, crawlId, boruts.checkInId, { name: 'Klet' }),
      );

      expect(undone.status).toBe(200);
      expect(changed.status).toBe(403);
      expect(changed.body).toMatchObject({ code: 'not_yours' });
      expect(await kindsFrom(crawlId, from)).toEqual(['check-in gone']);
      expect(await j.stops(crawlId)).toEqual([{ place: 'Pri Mari', by: ['Borut'] }]);
      expectQuiet();
    });

    it('the undo is first, and the change names the undone check-in: check_in_gone', async () => {
      const { dora, ana, crawlId, anas, from } = await aStopOfTwo();

      const [undone, changed] = await inOrder(
        crawlId,
        () => j.undo(dora, crawlId, anas.checkInId),
        () => j.changeVenue(ana, crawlId, anas.checkInId, { name: 'Klet' }),
      );

      expect(undone.status).toBe(200);
      expect(changed.status).toBe(409);
      expect(changed.body).toMatchObject({ code: 'check_in_gone' });
      expect(await kindsFrom(crawlId, from)).toEqual(['check-in gone']);
      expectQuiet();
    });

    it('the change is first: the stop moves whole, and then the one check-in is undone', async () => {
      const { dora, ana, crawlId, anas, from } = await aStopOfTwo();

      const [changed, undone] = await inOrder(
        crawlId,
        () => j.changeVenue(ana, crawlId, anas.checkInId, { name: 'Klet' }),
        () => j.undo(dora, crawlId, anas.checkInId),
      );

      expect(changed.status).toBe(200);
      expect(undone.status).toBe(200);
      expect(await kindsFrom(crawlId, from)).toEqual([
        'place',
        'check-in',
        'check-in',
        'check-in gone',
      ]);
      expect(await j.stops(crawlId)).toEqual([{ place: 'Klet', by: ['Borut'] }]);
      expectGapless(await j.crawlFeed(crawlId));
      expectQuiet();
    });
  });

  describe('a new place whose ID another crawl takes at the same moment', () => {
    it('the other crawl’s insert is first: place_taken, and nothing is written', async () => {
      const { ana, crawlId, anas, from } = await aStopAndALateCheckIn();
      const eva = await j.adminWithCrawl('Eva');
      const placeId = uuidV7();
      // Another crawl's transaction has a place with this ID and has not committed: the call's
      // look finds nothing, and its insert waits for that row.
      const other = await holdTransaction(ds);
      held.push(other);
      await other.query(
        `INSERT INTO crawl_places (id, crawl_id, name, source, created_at)
         VALUES ($1, $2, 'Elsewhere', 'user', $3)`,
        [placeId, eva.crawlId, clock.now()],
      );

      const changed = sent(j.changeVenue(ana, crawlId, anas.checkInId, { id: placeId }));
      await waitForWaiting(ds, /INSERT INTO crawl_places/, 1);
      await other.release();
      const res = await changed;

      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: 'place_taken' });
      expect(await kindsFrom(crawlId, from)).toEqual([]);
      expect(await j.stops(crawlId)).toEqual([{ place: 'Pri Mari', by: ['Ana'] }]);
      expectQuiet();
    });
  });

  describe('the same call twice at once', () => {
    it('two undos of one check-in, by its maker and by an admin: one counts, the other is check_in_gone', async () => {
      const { dora, ana, crawlId, anas, from } = await aStopAndALateCheckIn();

      const [one, two] = await inOrder(
        crawlId,
        () => j.undo(ana, crawlId, anas.checkInId),
        () => j.undo(dora, crawlId, anas.checkInId),
      );

      expect(one.status).toBe(200);
      expect(two.status).toBe(409);
      expect(two.body).toMatchObject({ code: 'check_in_gone' });
      expect(await kindsFrom(crawlId, from)).toEqual(['check-in gone']);
      expect(await j.undoneRows(crawlId)).toHaveLength(1);
      expectQuiet();
    });

    it('two changes of one stop to two new places: the second moves it on from where the first put it', async () => {
      const { dora, ana, crawlId, anas, from } = await aStopAndALateCheckIn();
      const bar = uuidV7();

      const [one, two] = await inOrder(
        crawlId,
        () => j.changeVenue(ana, crawlId, anas.checkInId, { name: 'Klet', lat: 1, lng: 2 }),
        () => j.changeVenue(dora, crawlId, anas.checkInId, { id: bar, name: 'Bar' }),
      );

      expect(one.status).toBe(200);
      expect(two.status).toBe(200);
      expect(await kindsFrom(crawlId, from)).toEqual(['place', 'check-in', 'place', 'check-in']);
      expect(await j.stops(crawlId)).toEqual([{ place: 'Bar', by: ['Ana'] }]);
      const counted: { venue_change_records: number }[] = await ds.query(
        'SELECT venue_change_records FROM crawls WHERE id = $1',
        [crawlId],
      );
      expect(counted[0]!.venue_change_records).toBe(4);
      expectGapless(await j.crawlFeed(crawlId));
      expectQuiet();
    });
  });
});
