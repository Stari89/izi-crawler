import { JOIN_REQUESTS_WAITING_MAX } from '@izi-crawler/shared';
import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import type { DataSource } from 'typeorm';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import { type Admin, type SignedIn, expectGapless, joining } from './support/joining.js';
import { type HeldTransaction, holdTransaction, waitForWaiting } from './support/locks.js';

/**
 * Removing, making an admin and stepping down against each other and against End, leaving, a
 * let-in, "Delete my data" and a push. Each race is held in place: the test owns a transaction
 * that holds the crawl's row, lets the two calls run up to the lock they must wait for, and then
 * lets go. Two calls that wait for one row get it in the order they came. Every transaction locks
 * persons in ascending ID and then crawls, so none of these may deadlock: the log must stay empty
 * of them. After each, the crawl still has an admin.
 */
describe('removing and admins, at the same moment as something else', () => {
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
  const code = (res: Response) => [res.status, (res.body as { code?: string }).code];

  /**
   * Runs two calls on the crawl so that the first takes the crawl's row before the second. The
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

  async function admin(first: Admin, name: string): Promise<SignedIn> {
    const device = await member(first, name);
    const res = await j.makeAdmin(first, first.crawlId, device.personId);
    if (res.status !== 200) throw new Error(`make-admin: ${res.status}`);
    return device;
  }

  const past = async (crawlId: string): Promise<[string, string][]> =>
    (
      await ds.query<{ person_id: string; how: string }[]>(
        'SELECT person_id, how FROM crawl_past_members WHERE crawl_id = $1 ORDER BY person_id',
        [crawlId],
      )
    ).map((row) => [row.person_id, row.how]);
  const memberIds = async (crawlId: string) => (await j.members(crawlId)).map((m) => m.person_id);
  const adminIds = async (crawlId: string) =>
    (await j.members(crawlId)).filter((m) => m.is_admin).map((m) => m.person_id);
  const kindsOf = async (device: SignedIn, from: number) =>
    (await j.personFeed(device)).slice(from).map((c) => (c.record ? c.kind : `${c.kind} gone`));
  const exists = async (table: 'persons' | 'crawls', id: string) =>
    (await ds.query(`SELECT 1 FROM ${table} WHERE id = $1`, [id])).length > 0;

  /** The feeds have no gaps, and a crawl with members has an admin. */
  async function expectSound(crawlId: string, ...devices: SignedIn[]): Promise<void> {
    if (await exists('crawls', crawlId)) {
      expectGapless(await j.crawlFeed(crawlId));
      if ((await memberIds(crawlId)).length > 0) {
        expect((await adminIds(crawlId)).length).toBeGreaterThan(0);
      }
      // A person is a member or a past member, never both.
      const both = await ds.query(
        `SELECT 1 FROM crawl_members m JOIN crawl_past_members p
         ON p.crawl_id = m.crawl_id AND p.person_id = m.person_id WHERE m.crawl_id = $1`,
        [crawlId],
      );
      expect(both).toEqual([]);
    }
    for (const device of devices) {
      if (await exists('persons', device.personId)) expectGapless(await j.personFeed(device));
    }
    expectQuiet();
  }

  describe('a removal against End by another admin', () => {
    it('the removal is first: the removed one is told nothing of the end', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const cene = await admin(ana, 'Cene');
      const from = (await j.personFeed(borut)).length;

      const [removed, ended] = await inOrder(
        ana.crawlId,
        () => j.remove(cene, ana.crawlId, borut.personId),
        () => j.end(ana, ana.crawlId),
        'a person',
      );

      expect([removed.status, ended.status]).toEqual([200, 200]);
      expect(await kindsOf(borut, from)).toEqual(['crawl gone', 'removal']);
      expect(await past(ana.crawlId)).toEqual([[borut.personId, 'removed']]);
      expect((await j.pull(borut, ana.crawlId)).crawl.status).toBe('unavailable');
      await expectSound(ana.crawlId, ana, borut, cene);
    });

    it('the End is first: nobody is removed, and the member is told the end as a member', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const cene = await admin(ana, 'Cene');
      const from = (await j.personFeed(borut)).length;

      const [ended, removed] = await inOrder(
        ana.crawlId,
        () => j.end(ana, ana.crawlId),
        () => j.remove(cene, ana.crawlId, borut.personId),
        'a person',
      );

      expect(ended.status).toBe(200);
      expect(code(removed)).toEqual([409, 'crawl_ended']);
      expect(await kindsOf(borut, from)).toEqual(['crawl']);
      expect(await past(ana.crawlId)).toEqual([]);
      expect((await j.pull(borut, ana.crawlId)).crawl.status).toBe('ok');
      await expectSound(ana.crawlId, ana, borut, cene);
    });
  });

  describe('a removal against the same member leaving', () => {
    it('the removal is first: they were removed, and their leave finds no crawl', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const from = (await j.personFeed(borut)).length;

      const [removed, left] = await inOrder(
        ana.crawlId,
        () => j.remove(ana, ana.crawlId, borut.personId),
        () => j.leave(borut, ana.crawlId),
        'a person',
      );

      expect(removed.status).toBe(200);
      expect(code(left)).toEqual([404, 'crawl_not_found']);
      expect(await past(ana.crawlId)).toEqual([[borut.personId, 'removed']]);
      expect(await kindsOf(borut, from)).toEqual(['crawl gone', 'removal']);
      expect((await j.pull(borut, ana.crawlId)).crawl.status).toBe('unavailable');
      await expectSound(ana.crawlId, ana, borut);
    });

    it('the leave is first: they left, the removal has nothing to do, and they keep the crawl', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const from = (await j.personFeed(borut)).length;

      const [left, removed] = await inOrder(
        ana.crawlId,
        () => j.leave(borut, ana.crawlId),
        () => j.remove(ana, ana.crawlId, borut.personId),
        'a person',
      );

      expect([left.status, removed.status]).toEqual([200, 200]);
      expect(await past(ana.crawlId)).toEqual([[borut.personId, 'left']]);
      expect(await kindsOf(borut, from)).toEqual(['crawl']);
      expect((await j.pull(borut, ana.crawlId)).crawl.status).toBe('ok');
      await expectSound(ana.crawlId, ana, borut);
    });
  });

  describe('a removal against "Delete my data" of the same member', () => {
    it('the removal is first: the delete then takes their row of the crawl with them', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const before = (await j.crawlFeed(ana.crawlId)).length;

      const [removed, deleted] = await inOrder(
        ana.crawlId,
        () => j.remove(ana, ana.crawlId, borut.personId),
        () => j.deleteMe(borut),
        'a person',
      );

      expect([removed.status, deleted.status]).toEqual([200, 204]);
      expect(await past(ana.crawlId)).toEqual([]);
      expect(await exists('persons', borut.personId)).toBe(false);
      expect((await j.crawlFeed(ana.crawlId)).slice(before)).toMatchObject([
        { kind: 'member', record_id: borut.personId, record: null },
      ]);
      await expectSound(ana.crawlId, ana);
    });

    it('the delete is first: the removal has nothing to do', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const before = (await j.crawlFeed(ana.crawlId)).length;

      const [deleted, removed] = await inOrder(
        ana.crawlId,
        () => j.deleteMe(borut),
        () => j.remove(ana, ana.crawlId, borut.personId),
        'a person',
      );

      expect([deleted.status, removed.status]).toEqual([204, 200]);
      expect(await past(ana.crawlId)).toEqual([]);
      expect((await j.crawlFeed(ana.crawlId)).slice(before)).toMatchObject([
        { kind: 'member', record_id: borut.personId, record: null },
      ]);
      await expectSound(ana.crawlId, ana);
    });
  });

  describe('a removal against a push of the same member', () => {
    const newName = (device: SignedIn) => j.push(device, [{ type: 'set-name', name: 'Bo' }]);

    it('the removal is first: the crawl never hears the new name', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');

      const [removed, pushed] = await inOrder(
        ana.crawlId,
        () => j.remove(ana, ana.crawlId, borut.personId),
        () => newName(borut),
        'a person',
      );

      expect(removed.status).toBe(200);
      await j.accepted(pushed);
      expect((await j.crawlFeed(ana.crawlId)).at(-1)).toMatchObject({
        kind: 'member',
        record_id: borut.personId,
        record: null,
      });
      expect(JSON.stringify(await j.crawlFeed(ana.crawlId))).not.toContain('"Bo"');
      await expectSound(ana.crawlId, ana, borut);
    });

    it('the push is first: the new name reaches the crawl, and then they are removed', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');

      const [pushed, removed] = await inOrder(
        ana.crawlId,
        () => newName(borut),
        () => j.remove(ana, ana.crawlId, borut.personId),
        'a person',
      );

      await j.accepted(pushed);
      expect(removed.status).toBe(200);
      expect((await j.crawlFeed(ana.crawlId)).slice(-2)).toMatchObject([
        { kind: 'member', record: { name: 'Bo' } },
        { kind: 'member', record_id: borut.personId, record: null },
      ]);
      expect(await past(ana.crawlId)).toEqual([[borut.personId, 'removed']]);
      await expectSound(ana.crawlId, ana, borut);
    });
  });

  describe('a removal against a let-in', () => {
    it('of someone else: both happen, in the order they came', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const cene = await admin(ana, 'Cene');
      const dora = await j.person('Dora');
      const requestId = await j.asked(dora, ana);
      const before = (await j.crawlFeed(ana.crawlId)).length;

      const [removed, answered] = await inOrder(
        ana.crawlId,
        () => j.remove(ana, ana.crawlId, borut.personId),
        () => j.answer(cene, ana.crawlId, requestId, 'let-in'),
        'the crawl',
      );

      expect([removed.status, answered.status]).toEqual([200, 200]);
      expect((await j.crawlFeed(ana.crawlId)).slice(before).map((c) => c.record_id)).toEqual([
        borut.personId,
        dora.personId,
        requestId,
      ]);
      expect(await memberIds(ana.crawlId)).toEqual([ana.personId, cene.personId, dora.personId]);
      await expectSound(ana.crawlId, ana, borut, cene, dora);
    });

    it('of the one removed earlier, let in first: they are in, and then removed again', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const cene = await admin(ana, 'Cene');
      await j.removed(ana, ana.crawlId, borut);
      const requestId = await j.asked(borut, ana);
      const from = (await j.personFeed(borut)).length;

      const [answered, removed] = await inOrder(
        ana.crawlId,
        () => j.answer(ana, ana.crawlId, requestId, 'let-in'),
        () => j.remove(cene, ana.crawlId, borut.personId),
        'the crawl',
      );

      expect([answered.status, removed.status]).toEqual([200, 200]);
      expect(await kindsOf(borut, from)).toEqual([
        'crawl',
        'join-request',
        'crawl gone',
        'removal',
      ]);
      expect(await past(ana.crawlId)).toEqual([[borut.personId, 'removed']]);
      expect(await memberIds(ana.crawlId)).toEqual([ana.personId, cene.personId]);
      await expectSound(ana.crawlId, ana, borut, cene);
    });

    it('of the one removed earlier, the removal first: it has nothing to do, and they are let in', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const cene = await admin(ana, 'Cene');
      await j.removed(ana, ana.crawlId, borut);
      const requestId = await j.asked(borut, ana);

      const [removed, answered] = await inOrder(
        ana.crawlId,
        () => j.remove(cene, ana.crawlId, borut.personId),
        () => j.answer(ana, ana.crawlId, requestId, 'let-in'),
        'the crawl',
      );

      expect([removed.status, answered.status]).toEqual([200, 200]);
      expect(await past(ana.crawlId)).toEqual([]);
      expect(await memberIds(ana.crawlId)).toContain(borut.personId);
      await expectSound(ana.crawlId, ana, borut, cene);
    });
  });

  describe('a removal whose needs grew while it waited', () => {
    /**
     * The removal read, with no lock, that it has nobody to remove, so it holds only the caller.
     * By the time it has the crawl's row the person is a member. It must start over and take their
     * row first: going on, it would write to their feed with the crawl held, while their own push
     * holds their row and waits for the crawl. That is a deadlock, and the log would say so.
     */
    it('let in meanwhile: it starts over and takes their row first, with their own push in the way', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const cene = await admin(ana, 'Cene');
      await j.removed(ana, ana.crawlId, borut);
      const requestId = await j.asked(borut, ana);

      const crawl = await holdTransaction(ds);
      held.push(crawl);
      await crawl.lockCrawl(ana.crawlId);
      const answering = sent(j.answer(ana, ana.crawlId, requestId, 'let-in'));
      await waitForWaiting(ds, CRAWLS, 1);
      const removing = sent(j.remove(cene, ana.crawlId, borut.personId));
      await waitForWaiting(ds, CRAWLS, 2);
      const pushing = sent(j.push(borut, [{ type: 'set-name', name: 'Bo' }]));
      await waitForWaiting(ds, PERSONS, 1);
      await crawl.release();

      const [answered, removed, pushed] = await Promise.all([answering, removing, pushing]);
      expect([answered.status, removed.status]).toEqual([200, 200]);
      await j.accepted(pushed);
      expect(await past(ana.crawlId)).toEqual([[borut.personId, 'removed']]);
      expect(await memberIds(ana.crawlId)).toEqual([ana.personId, cene.personId]);
      await expectSound(ana.crawlId, ana, borut, cene);
    });

    it('stepped down meanwhile: it starts over and takes their row first, with their own push in the way', async () => {
      const ana = await j.adminWithCrawl();
      const cene = await admin(ana, 'Cene');

      const crawl = await holdTransaction(ds);
      held.push(crawl);
      await crawl.lockCrawl(ana.crawlId);
      const stepping = sent(j.stepDown(cene, ana.crawlId));
      await waitForWaiting(ds, CRAWLS, 1);
      const removing = sent(j.remove(ana, ana.crawlId, cene.personId));
      await waitForWaiting(ds, CRAWLS, 2);
      const pushing = sent(j.push(cene, [{ type: 'set-name', name: 'Ce' }]));
      await waitForWaiting(ds, PERSONS, 1);
      await crawl.release();

      const [stepped, removed, pushed] = await Promise.all([stepping, removing, pushing]);
      expect([stepped.status, removed.status]).toEqual([200, 200]);
      await j.accepted(pushed);
      expect(await past(ana.crawlId)).toEqual([[cene.personId, 'removed']]);
      await expectSound(ana.crawlId, ana, cene);
    });
  });

  describe('a removal against the removed one asking again', () => {
    it('someone removed a moment ago asks while another member is removed: the request says "removed earlier"', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const cene = await member(ana, 'Cene');

      // Borut is removed while Cene, removed a moment before, asks again.
      await j.removed(ana, ana.crawlId, cene);
      const [removed, asked] = await inOrder(
        ana.crawlId,
        () => j.remove(ana, ana.crawlId, borut.personId),
        () => j.ask(cene, ana.code),
        'the crawl',
      );

      expect([removed.status, asked.status]).toEqual([200, 200]);
      expect(asked.body.request).toMatchObject({ answeredBy: 'admins' });
      expect((await j.crawlFeed(ana.crawlId)).at(-1)).toMatchObject({
        kind: 'join-request',
        record: { name: 'Cene', removedEarlier: true },
      });
      await expectSound(ana.crawlId, ana, borut, cene);
    });

    it('a member’s own ask behind their removal is an ask of someone removed earlier', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      expect((await j.settings(ana, ana.crawlId, { letsIn: 'members' })).status).toBe(200);

      const [removed, asked] = await inOrder(
        ana.crawlId,
        () => j.remove(ana, ana.crawlId, borut.personId),
        () => j.ask(borut, ana.code),
        'a person',
      );

      expect([removed.status, asked.status]).toEqual([200, 200]);
      expect(asked.body.request).toMatchObject({ status: 'waiting', answeredBy: 'admins' });
      expect((await j.crawlFeed(ana.crawlId)).at(-1)).toMatchObject({
        kind: 'join-request',
        record: { name: 'Borut', removedEarlier: true },
      });
      await expectSound(ana.crawlId, ana, borut);
    });

    it('a member’s own ask behind their removal, where too many wait: a wrong code to them, not "too many"', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      for (let i = 0; i < JOIN_REQUESTS_WAITING_MAX; i++) {
        await j.asked(await j.person(`Waiting ${i}`), ana);
      }
      const feed = (await j.personFeed(borut)).length;

      // The look saw a member; by the time the ask holds the crawl they were removed from it.
      const [removed, asked] = await inOrder(
        ana.crawlId,
        () => j.remove(ana, ana.crawlId, borut.personId),
        () => j.ask(borut, ana.code),
        'a person',
      );

      expect(removed.status).toBe(200);
      expect(asked.status).toBe(404);
      expect(asked.body).toEqual((await j.ask(borut, 'ZZZZZZ')).body);
      // Only the removal's two changes: the ask wrote nothing.
      expect(await kindsOf(borut, feed)).toEqual(['crawl gone', 'removal']);
      await expectSound(ana.crawlId, ana, borut);
    });

    it('a member’s own ask ahead of their removal is refused, and then they are removed', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');

      const [asked, removed] = await inOrder(
        ana.crawlId,
        () => j.ask(borut, ana.code),
        () => j.remove(ana, ana.crawlId, borut.personId),
        'a person',
      );

      expect(code(asked)).toEqual([409, 'already_in_crawl']);
      expect(removed.status).toBe(200);
      expect(await past(ana.crawlId)).toEqual([[borut.personId, 'removed']]);
      expect(await j.requestRows(ana.crawlId)).toEqual([]);
      await expectSound(ana.crawlId, ana, borut);
    });

    it('a decline of their request against a second removal elsewhere in the crew: both happen', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const cene = await admin(ana, 'Cene');
      const dora = await member(ana, 'Dora');
      await j.removed(ana, ana.crawlId, borut);
      const requestId = await j.asked(borut, ana);

      const [declined, removed] = await inOrder(
        ana.crawlId,
        () => j.answer(cene, ana.crawlId, requestId, 'decline'),
        () => j.remove(ana, ana.crawlId, dora.personId),
        'the crawl',
      );

      expect([declined.status, removed.status]).toEqual([200, 200]);
      expect(await past(ana.crawlId)).toEqual(
        [
          [borut.personId, 'removed'],
          [dora.personId, 'removed'],
        ].sort(),
      );
      await expectSound(ana.crawlId, ana, borut, cene, dora);
    });
  });

  describe('two admins remove at once', () => {
    it('the same member: removed once, told once', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const cene = await admin(ana, 'Cene');
      const from = (await j.personFeed(borut)).length;
      const before = (await j.crawlFeed(ana.crawlId)).length;

      const [one, two] = await inOrder(
        ana.crawlId,
        () => j.remove(ana, ana.crawlId, borut.personId),
        () => j.remove(cene, ana.crawlId, borut.personId),
        'a person',
      );

      expect([one.status, two.status]).toEqual([200, 200]);
      expect(await kindsOf(borut, from)).toEqual(['crawl gone', 'removal']);
      expect(await j.crawlFeed(ana.crawlId)).toHaveLength(before + 1);
      await expectSound(ana.crawlId, ana, borut, cene);
    });

    it('each other: both are refused, and both stay admins', async () => {
      const ana = await j.adminWithCrawl();
      const cene = await admin(ana, 'Cene');
      const before = await j.crawlFeed(ana.crawlId);

      const [one, two] = await inOrder(
        ana.crawlId,
        () => j.remove(ana, ana.crawlId, cene.personId),
        () => j.remove(cene, ana.crawlId, ana.personId),
        'the crawl',
      );

      expect(code(one)).toEqual([403, 'target_is_admin']);
      expect(code(two)).toEqual([403, 'target_is_admin']);
      expect(await adminIds(ana.crawlId)).toEqual([ana.personId, cene.personId]);
      expect(await j.crawlFeed(ana.crawlId)).toEqual(before);
      await expectSound(ana.crawlId, ana, cene);
    });
  });

  describe('stepping down', () => {
    it('two admins at once: the first does, and the second is the only admin by then', async () => {
      const ana = await j.adminWithCrawl();
      await member(ana, 'Borut');
      const cene = await admin(ana, 'Cene');

      const [one, two] = await inOrder(
        ana.crawlId,
        () => j.stepDown(cene, ana.crawlId),
        () => j.stepDown(ana, ana.crawlId),
        'the crawl',
      );

      expect(one.status).toBe(200);
      expect(code(two)).toEqual([409, 'only_admin']);
      expect(await adminIds(ana.crawlId)).toEqual([ana.personId]);
      await expectSound(ana.crawlId, ana, cene);
    });

    it('against their own removal, stepping down first: they are a plain member by then, and are removed', async () => {
      const ana = await j.adminWithCrawl();
      const cene = await admin(ana, 'Cene');
      const from = (await j.personFeed(cene)).length;

      const [stepped, removed] = await inOrder(
        ana.crawlId,
        () => j.stepDown(cene, ana.crawlId),
        () => j.remove(ana, ana.crawlId, cene.personId),
        'the crawl',
      );

      expect([stepped.status, removed.status]).toEqual([200, 200]);
      expect(await memberIds(ana.crawlId)).toEqual([ana.personId]);
      expect(await past(ana.crawlId)).toEqual([[cene.personId, 'removed']]);
      expect(await kindsOf(cene, from)).toEqual(['crawl gone', 'removal']);
      await expectSound(ana.crawlId, ana, cene);
    });

    it('against their own removal, the removal first: it is refused, and then they step down', async () => {
      const ana = await j.adminWithCrawl();
      const cene = await admin(ana, 'Cene');

      const [removed, stepped] = await inOrder(
        ana.crawlId,
        () => j.remove(ana, ana.crawlId, cene.personId),
        () => j.stepDown(cene, ana.crawlId),
        'the crawl',
      );

      expect(code(removed)).toEqual([403, 'target_is_admin']);
      expect(stepped.status).toBe(200);
      expect(await memberIds(ana.crawlId)).toEqual([ana.personId, cene.personId]);
      expect(await adminIds(ana.crawlId)).toEqual([ana.personId]);
      await expectSound(ana.crawlId, ana, cene);
    });

    it('against the other admin leaving, the leave first: the one who stays cannot step down', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const cene = await admin(ana, 'Cene');

      const [left, stepped] = await inOrder(
        ana.crawlId,
        () => j.leave(ana, ana.crawlId),
        () => j.stepDown(cene, ana.crawlId),
        'the crawl',
      );

      expect(left.status).toBe(200);
      expect(code(stepped)).toEqual([409, 'only_admin']);
      expect(await adminIds(ana.crawlId)).toEqual([cene.personId]);
      await expectSound(ana.crawlId, ana, borut, cene);
    });

    it('against the other admin leaving, stepping down first: the role passes on to who joined first', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const cene = await admin(ana, 'Cene');

      const [stepped, left] = await inOrder(
        ana.crawlId,
        () => j.stepDown(cene, ana.crawlId),
        () => j.leave(ana, ana.crawlId),
        'the crawl',
      );

      expect([stepped.status, left.status]).toEqual([200, 200]);
      expect(await adminIds(ana.crawlId)).toEqual([borut.personId]);
      await expectSound(ana.crawlId, ana, borut, cene);
    });

    it('against "Delete my data" of the other admin, stepping down first: the role passes on', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const cene = await admin(ana, 'Cene');

      const [stepped, deleted] = await inOrder(
        ana.crawlId,
        () => j.stepDown(cene, ana.crawlId),
        () => j.deleteMe(ana),
        'the crawl',
      );

      expect([stepped.status, deleted.status]).toEqual([200, 204]);
      expect(await adminIds(ana.crawlId)).toEqual([borut.personId]);
      await expectSound(ana.crawlId, borut, cene);
    });

    it('against "Delete my data" of the other admin, the delete first: the one who stays cannot step down', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const cene = await admin(ana, 'Cene');

      const [deleted, stepped] = await inOrder(
        ana.crawlId,
        () => j.deleteMe(ana),
        () => j.stepDown(cene, ana.crawlId),
        'the crawl',
      );

      expect(deleted.status).toBe(204);
      expect(code(stepped)).toEqual([409, 'only_admin']);
      expect(await adminIds(ana.crawlId)).toEqual([cene.personId]);
      await expectSound(ana.crawlId, borut, cene);
    });

    it('against End by the other admin: the crawl ends either way, with an admin', async () => {
      const ana = await j.adminWithCrawl();
      const cene = await admin(ana, 'Cene');

      const [stepped, ended] = await inOrder(
        ana.crawlId,
        () => j.stepDown(cene, ana.crawlId),
        () => j.end(ana, ana.crawlId),
        'a person',
      );

      expect([stepped.status, ended.status]).toEqual([200, 200]);
      expect(await adminIds(ana.crawlId)).toEqual([ana.personId]);
      await expectSound(ana.crawlId, ana, cene);
    });
  });

  describe('stepping down, against End by the other admin, the End first', () => {
    it('the step down finds the crawl ended, and both stay admins of it', async () => {
      const ana = await j.adminWithCrawl();
      const cene = await admin(ana, 'Cene');

      const [ended, stepped] = await inOrder(
        ana.crawlId,
        () => j.end(ana, ana.crawlId),
        () => j.stepDown(cene, ana.crawlId),
        'a person',
      );

      expect(ended.status).toBe(200);
      expect(code(stepped)).toEqual([409, 'crawl_ended']);
      expect(await adminIds(ana.crawlId)).toEqual([ana.personId, cene.personId]);
      await expectSound(ana.crawlId, ana, cene);
    });
  });

  describe('making an admin', () => {
    it('against "Delete my data" of that member, the delete first: nobody is made an admin', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');

      const [deleted, made] = await inOrder(
        ana.crawlId,
        () => j.deleteMe(borut),
        () => j.makeAdmin(ana, ana.crawlId, borut.personId),
        'the crawl',
      );

      expect(deleted.status).toBe(204);
      expect(code(made)).toEqual([409, 'member_gone']);
      expect(await adminIds(ana.crawlId)).toEqual([ana.personId]);
      await expectSound(ana.crawlId, ana);
    });

    it('against "Delete my data" of that member, the role first: an admin goes, and one stays', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');

      const [made, deleted] = await inOrder(
        ana.crawlId,
        () => j.makeAdmin(ana, ana.crawlId, borut.personId),
        () => j.deleteMe(borut),
        'the crawl',
      );

      expect([made.status, deleted.status]).toEqual([200, 204]);
      expect(await adminIds(ana.crawlId)).toEqual([ana.personId]);
      await expectSound(ana.crawlId, ana);
    });

    it('two admins make the same member an admin at once: one record', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const cene = await admin(ana, 'Cene');
      const before = (await j.crawlFeed(ana.crawlId)).length;

      const [one, two] = await inOrder(
        ana.crawlId,
        () => j.makeAdmin(ana, ana.crawlId, borut.personId),
        () => j.makeAdmin(cene, ana.crawlId, borut.personId),
        'the crawl',
      );

      expect([one.status, two.status]).toEqual([200, 200]);
      expect(await j.crawlFeed(ana.crawlId)).toHaveLength(before + 1);
      await expectSound(ana.crawlId, ana, borut, cene);
    });

    it('against the same member leaving, the leave first: nobody is made an admin', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');

      const [left, made] = await inOrder(
        ana.crawlId,
        () => j.leave(borut, ana.crawlId),
        () => j.makeAdmin(ana, ana.crawlId, borut.personId),
        'the crawl',
      );

      expect(left.status).toBe(200);
      expect(code(made)).toEqual([409, 'member_gone']);
      expect(await adminIds(ana.crawlId)).toEqual([ana.personId]);
      await expectSound(ana.crawlId, ana, borut);
    });

    it('against the same member leaving, the role first: an admin leaves, and one stays', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');

      const [made, left] = await inOrder(
        ana.crawlId,
        () => j.makeAdmin(ana, ana.crawlId, borut.personId),
        () => j.leave(borut, ana.crawlId),
        'the crawl',
      );

      expect([made.status, left.status]).toEqual([200, 200]);
      expect(await adminIds(ana.crawlId)).toEqual([ana.personId]);
      await expectSound(ana.crawlId, ana, borut);
    });

    it('against that member’s removal by another admin, the role first: they are not removed', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const cene = await admin(ana, 'Cene');

      const [made, removed] = await inOrder(
        ana.crawlId,
        () => j.makeAdmin(ana, ana.crawlId, borut.personId),
        () => j.remove(cene, ana.crawlId, borut.personId),
        'the crawl',
      );

      expect(made.status).toBe(200);
      expect(code(removed)).toEqual([403, 'target_is_admin']);
      expect(await adminIds(ana.crawlId)).toEqual([ana.personId, borut.personId, cene.personId]);
      expect(await past(ana.crawlId)).toEqual([]);
      await expectSound(ana.crawlId, ana, borut, cene);
    });

    it('against that member’s removal by another admin, the removal first: nobody is made an admin', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const cene = await admin(ana, 'Cene');

      const [removed, made] = await inOrder(
        ana.crawlId,
        () => j.remove(cene, ana.crawlId, borut.personId),
        () => j.makeAdmin(ana, ana.crawlId, borut.personId),
        'the crawl',
      );

      expect(removed.status).toBe(200);
      expect(code(made)).toEqual([409, 'member_gone']);
      expect(await past(ana.crawlId)).toEqual([[borut.personId, 'removed']]);
      await expectSound(ana.crawlId, ana, borut, cene);
    });

    it('against a new name of that member: the feed ends on the role and the name together', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');

      const [made, pushed] = await inOrder(
        ana.crawlId,
        () => j.makeAdmin(ana, ana.crawlId, borut.personId),
        () => j.push(borut, [{ type: 'set-name', name: 'Bo' }]),
        'the crawl',
      );

      expect(made.status).toBe(200);
      await j.accepted(pushed);
      expect((await j.crawlFeed(ana.crawlId)).slice(-2)).toMatchObject([
        { kind: 'member', record: { personId: borut.personId, name: 'Borut', isAdmin: true } },
        { kind: 'member', record: { personId: borut.personId, name: 'Bo', isAdmin: true } },
      ]);
      await expectSound(ana.crawlId, ana, borut);
    });
  });

  describe('what a call holds', () => {
    const settles = async (promise: Promise<Response>, ms: number) =>
      Promise.race([
        promise.then(() => true),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms)),
      ]);

    it('a removal takes the removed one’s row before the crawl’s', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const cene = await admin(ana, 'Cene');
      const row = await holdTransaction(ds);
      held.push(row);
      await row.lockPerson(borut.personId);

      const removing = sent(j.remove(ana, ana.crawlId, borut.personId));
      await waitForWaiting(ds, PERSONS, 1);
      // The crawl's row is free meanwhile: another admin's call on the crawl is answered.
      expect((await j.settings(cene, ana.crawlId, { name: 'Free' })).status).toBe(200);
      await row.release();

      expect((await removing).status).toBe(200);
    });

    it('an admin’s removal holds nobody but the caller and the one removed', async () => {
      // Dora is made first, so her ID is the lowest: a removal that needed her would stop at her row.
      const dora = await j.person('Dora');
      const ana = await j.adminWithCrawl();
      const early = await j.person('Early');
      const borut = await member(ana, 'Borut');
      const cene = await member(ana, 'Cene');
      const edo = await member(ana, 'Edo');
      await j.letIn(ana, dora);
      await j.letIn(ana, early);
      expect((await j.leave(edo, ana.crawlId)).status).toBe(200);
      await j.asked(await j.person('Waiting'), ana);
      const rows = await holdTransaction(ds);
      held.push(rows);
      for (const other of [dora, early, cene, edo]) await rows.lockPerson(other.personId);
      const waiting = await ds.query<{ person_id: string }[]>(
        'SELECT person_id FROM join_requests',
      );
      await rows.lockPerson(waiting[0]!.person_id);

      const removing = sent(j.remove(ana, ana.crawlId, borut.personId));
      expect(await settles(removing, 3000)).toBe(true);
      expect((await removing).status).toBe(200);
      // And with nothing to do it holds the caller alone: someone who left, someone not there.
      const nothing = sent(j.remove(ana, ana.crawlId, edo.personId));
      expect(await settles(nothing, 3000)).toBe(true);
      expect((await nothing).status).toBe(200);
      expectQuiet();
    });

    it('a plain member’s removal, a stranger’s, and one of an admin hold nobody but the caller', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const cene = await member(ana, 'Cene');
      const stranger = await j.person('Stranger');
      const rows = await holdTransaction(ds);
      held.push(rows);
      await rows.lockPerson(cene.personId);
      await rows.lockPerson(ana.personId);

      expect(code(await j.remove(borut, ana.crawlId, cene.personId))).toEqual([403, 'not_admin']);
      expect(code(await j.remove(stranger, ana.crawlId, cene.personId))).toEqual([
        404,
        'crawl_not_found',
      ]);
      expect(code(await j.remove(borut, ana.crawlId, ana.personId))).toEqual([
        403,
        'target_is_admin',
      ]);
      expectQuiet();
    });

    it('making an admin and stepping down hold nobody but the caller', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      const cene = await admin(ana, 'Cene');
      const rows = await holdTransaction(ds);
      held.push(rows);
      await rows.lockPerson(borut.personId);
      await rows.lockPerson(cene.personId);

      const made = sent(j.makeAdmin(ana, ana.crawlId, borut.personId));
      expect(await settles(made, 3000)).toBe(true);
      expect((await made).status).toBe(200);
      const stepped = sent(j.stepDown(ana, ana.crawlId));
      expect(await settles(stepped, 3000)).toBe(true);
      expect((await stepped).status).toBe(200);
      expectQuiet();
    });
  });
});
