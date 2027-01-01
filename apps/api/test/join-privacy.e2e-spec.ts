import { INVITE_MISSES_MAX } from '@izi-crawler/shared';
import type { INestApplication } from '@nestjs/common';
import request, { type Response } from 'supertest';
import type { DataSource } from 'typeorm';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import { type TestDevice, uuidV7 } from './support/device.js';
import { type Admin, type SignedIn, expectGapless, joining } from './support/joining.js';
import { type HeldTransaction, holdTransaction, waitForWaiting } from './support/locks.js';

/**
 * What joining keeps from people who are not meant to have it:
 * - a request to join reaches only whoever may answer it, through the crawl's feed;
 * - the look-up answers someone who was removed as it answers a wrong code;
 * - a request's last record repeats the card its person holds;
 * - the starter's name stays as it was once the starter has gone;
 * - "Delete my data" takes the person's name out of every crawl's feed.
 */
describe('joining, and what is kept from whom', () => {
  let app: INestApplication;
  let ds: DataSource;
  let clock: FakeClock;
  let held: HeldTransaction[] = [];
  let warnings: string[] = [];
  const j = joining(() => ({ app, ds, clock }));

  beforeAll(async () => {
    ({ app, ds, clock } = await bootTestApp());
    app.useLogger({
      log: () => undefined,
      error: () => undefined,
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
    for (const one of held) await one.release().catch(() => undefined);
    held = [];
  });

  const http = () => request(app.getHttpServer());
  const as = (device: SignedIn, req: request.Test) =>
    req.set('Authorization', `Bearer ${device.token}`);
  const ok = (res: Response): void => {
    if (res.status >= 300) throw new Error(`${res.status} ${JSON.stringify(res.body)}`);
  };
  const feedSeq = async (crawlId: string): Promise<number> =>
    Number((await ds.query('SELECT feed_seq FROM crawls WHERE id = $1', [crawlId]))[0].feed_seq);
  const lookUp = (device: SignedIn, code: string) =>
    as(device, http().post('/invites/lookup')).send({ code });
  const setName = async (device: SignedIn, name: string) =>
    j.accepted(await j.push(device, [{ type: 'set-name', name }]));

  type Wire = { seq: number; kind?: string; id?: string; record?: Record<string, unknown> };
  type Page = { status: string; changes: Wire[]; position: number; more: boolean };

  /** One page of the crawl's feed as this person is sent it, as it came over the wire. */
  async function page(device: SignedIn, crawlId: string, after: number): Promise<Page> {
    const res = await as(device, http().post('/sync/pull')).send({
      person: { after: 0 },
      crawls: [{ crawlId, after }],
    });
    ok(res);
    return res.body.crawls[0] as Page;
  }

  /**
   * A device's copy of the requests of one crawl: it reads the feed on from where it stopped,
   * like the app, and keeps what the records and the gones say. Every page it is sent must
   * follow on with no gap, whatever was hidden from it.
   */
  function reader(device: SignedIn, crawlId: string) {
    let position = 0;
    const requests = new Map<string, Record<string, unknown>>();
    return {
      /** Reads to the end, and answers with the names of the requests it holds, in order. */
      async names(): Promise<string[]> {
        for (;;) {
          const got = await page(device, crawlId, position);
          expect(got.status).toBe('ok');
          expect(got.changes.map((change) => change.seq)).toEqual(
            got.changes.map((_, i) => position + 1 + i),
          );
          for (const change of got.changes) {
            if (change.kind !== 'join-request') continue;
            if (change.record) requests.set(change.id!, change.record);
            else requests.delete(change.id!);
          }
          position = got.position;
          if (!got.more) break;
        }
        return [...requests.values()].map((record) => record.name as string).sort();
      },
      position: () => position,
    };
  }

  /**
   * The rule for someone who may not answer: from every position of the crawl's feed they are
   * sent no record of these requests (`'all'`: of no request), and none of `words` (the names
   * of those who asked). A change that is kept from them has its number and nothing else.
   */
  async function expectNoRequest(
    device: SignedIn,
    crawlId: string,
    hidden: string[] | 'all',
    words: string[] = [],
  ): Promise<void> {
    const last = await feedSeq(crawlId);
    for (let after = 0; after <= last + 1; after++) {
      const got = await page(device, crawlId, after);
      expect(got.status).toBe('ok');
      for (const change of got.changes) {
        if (change.kind === undefined) expect(Object.keys(change)).toEqual(['seq']);
        if (change.kind === 'join-request' && (hidden === 'all' || hidden.includes(change.id!))) {
          expect(change.record).toBeUndefined();
        }
      }
      const text = JSON.stringify(got);
      for (const word of words) expect(text).not.toContain(word);
    }
  }

  /** Ana's crawl with Cene let in, and Dora let in and then removed. */
  async function crew(): Promise<{ ana: Admin; cene: SignedIn; dora: SignedIn }> {
    const ana = await j.adminWithCrawl();
    const cene = await j.person('Cene');
    const dora = await j.person('Dora');
    await j.letIn(ana, cene);
    await j.letIn(ana, dora);
    await j.removed(ana, ana.crawlId, dora);
    return { ana, cene, dora };
  }

  describe('a request to join reaches only whoever may answer it', () => {
    it('only the admins are sent it while the crawl says admins, from any position', async () => {
      const { ana, cene } = await crew();
      const borut = await j.person('Borut');
      const requestId = await j.asked(borut, ana);

      expect(await reader(ana, ana.crawlId).names()).toEqual(['Borut']);
      expect(await reader(cene, ana.crawlId).names()).toEqual([]);
      await expectNoRequest(cene, ana.crawlId, 'all', ['Borut', requestId]);
      // The member's numbers reach the feed's end all the same.
      const member = reader(cene, ana.crawlId);
      await member.names();
      expect(member.position()).toBe(await feedSeq(ana.crawlId));
      // And the server answers them as before: they may not.
      expect((await j.answer(cene, ana.crawlId, requestId, 'let-in')).status).toBe(403);
    });

    it('the one who gains the right is given the requests that wait, and the one who loses it has them taken away', async () => {
      const { ana, cene, dora } = await crew();
      const borut = await j.person('Borut');
      const anas = reader(ana, ana.crawlId);
      const cenes = reader(cene, ana.crawlId);
      await j.asked(borut, ana);
      const doras = await j.asked(dora, ana);
      expect(await anas.names()).toEqual(['Borut', 'Dora']);
      expect(await cenes.names()).toEqual([]);

      // Any member lets people in: Cene may answer Borut, and not Dora, who was removed earlier.
      ok(await j.settings(ana, ana.crawlId, { letsIn: 'members' }));
      expect(await cenes.names()).toEqual(['Borut']);
      expect(await anas.names()).toEqual(['Borut', 'Dora']);
      expect(await reader(cene, ana.crawlId).names()).toEqual(['Borut']);
      await expectNoRequest(cene, ana.crawlId, [doras]);

      // Back to admins: Cene loses Borut.
      ok(await j.settings(ana, ana.crawlId, { letsIn: 'admins' }));
      expect(await cenes.names()).toEqual([]);
      expect(await anas.names()).toEqual(['Borut', 'Dora']);
      await expectNoRequest(cene, ana.crawlId, 'all', ['Borut']);

      // An admin is sent all of them.
      ok(await j.makeAdmin(ana, ana.crawlId, cene.personId));
      expect(await cenes.names()).toEqual(['Borut', 'Dora']);
      expect(await reader(cene, ana.crawlId).names()).toEqual(['Borut', 'Dora']);

      // Stepping down takes them away again, and leaves them with the other admin.
      ok(await j.stepDown(cene, ana.crawlId));
      expect(await cenes.names()).toEqual([]);
      expect(await anas.names()).toEqual(['Borut', 'Dora']);
      await expectNoRequest(cene, ana.crawlId, 'all', ['Borut']);

      // Where any member answers, stepping down takes away only the removed-earlier one.
      ok(await j.settings(ana, ana.crawlId, { letsIn: 'members' }));
      ok(await j.makeAdmin(ana, ana.crawlId, cene.personId));
      expect(await cenes.names()).toEqual(['Borut', 'Dora']);
      ok(await j.stepDown(cene, ana.crawlId));
      expect(await cenes.names()).toEqual(['Borut']);
      expect(await anas.names()).toEqual(['Borut', 'Dora']);

      // A new name of someone who waits reaches those who may answer, and nobody else.
      await setName(dora, 'Dorotea');
      expect(await cenes.names()).toEqual(['Borut']);
      expect(await anas.names()).toEqual(['Borut', 'Dorotea']);
      await expectNoRequest(cene, ana.crawlId, [doras], ['Dorotea']);
      expectGapless(await j.crawlFeed(ana.crawlId));
    });

    it('a request that was answered or cancelled is sent to nobody any more, from any position', async () => {
      const { ana, cene } = await crew();
      const borut = await j.person('Borut');
      const erik = await j.person('Erik');
      const anas = reader(ana, ana.crawlId);
      const declined = await j.asked(borut, ana);
      const cancelled = await j.asked(erik, ana);
      expect(await anas.names()).toEqual(['Borut', 'Erik']);

      ok(await j.answer(ana, ana.crawlId, declined, 'decline'));
      ok(await j.cancel(erik, cancelled));

      // The device that had them loses them, and the history holds them for no reader.
      expect(await anas.names()).toEqual([]);
      for (const one of [ana, cene]) {
        await expectNoRequest(one, ana.crawlId, 'all', ['Borut', 'Erik']);
      }
    });

    it('someone who leaves loses the requests, within what they still read, and is sent none after', async () => {
      const { ana, cene } = await crew();
      ok(await j.settings(ana, ana.crawlId, { letsIn: 'members' }));
      const borut = await j.person('Borut');
      await j.asked(borut, ana);
      const cenes = reader(cene, ana.crawlId);
      const anas = reader(ana, ana.crawlId);
      expect(await cenes.names()).toEqual(['Borut']);

      ok(await j.leave(cene, ana.crawlId));

      expect(await cenes.names()).toEqual([]);
      expect(await anas.names()).toEqual(['Borut']);
      // What came after they left is not theirs, and a request is not either way.
      const erik = await j.person('Erik');
      await j.asked(erik, ana);
      expect(await cenes.names()).toEqual([]);
      const capped = await page(cene, ana.crawlId, 0);
      expect(capped.position).toBeLessThan(await feedSeq(ana.crawlId));
      expect(JSON.stringify(capped)).not.toContain('Borut');
      // Nor once it has ended and they read all of it.
      ok(await j.end(ana, ana.crawlId));
      const whole = reader(cene, ana.crawlId);
      expect(await whole.names()).toEqual([]);
      expect(whole.position()).toBe(await feedSeq(ana.crawlId));
      const all = JSON.stringify(await page(cene, ana.crawlId, 0));
      expect(all).not.toContain('Borut');
      expect(all).not.toContain('Erik');
    });

    it('someone who is let in, or back in, is given the requests a member may answer', async () => {
      const { ana, cene, dora } = await crew();
      ok(await j.settings(ana, ana.crawlId, { letsIn: 'members' }));
      const borut = await j.person('Borut');
      await j.asked(borut, ana);
      const doras = await j.asked(dora, ana);
      const cenes = reader(cene, ana.crawlId);
      expect(await cenes.names()).toEqual(['Borut']);
      ok(await j.leave(cene, ana.crawlId));
      expect(await cenes.names()).toEqual([]);

      // Cene reads on from where the device stopped, and Erik from the start.
      await j.letIn(ana, cene);
      const erik = await j.person('Erik');
      await j.letIn(ana, erik);

      expect(await cenes.names()).toEqual(['Borut']);
      expect(await reader(erik, ana.crawlId).names()).toEqual(['Borut']);
      await expectNoRequest(erik, ana.crawlId, [doras]);
      await expectNoRequest(cene, ana.crawlId, [doras]);
    });

    it('the member the role passes on to is given them: when the last admin leaves, and when they delete their data', async () => {
      for (const goes of ['leave', 'delete'] as const) {
        await ds.query('TRUNCATE persons, crawls CASCADE');
        const { ana, cene } = await crew();
        const borut = await j.person('Borut');
        await j.asked(borut, ana);
        const cenes = reader(cene, ana.crawlId);
        const anas = reader(ana, ana.crawlId);
        expect(await cenes.names()).toEqual([]);
        expect(await anas.names()).toEqual(['Borut']);

        ok(goes === 'leave' ? await j.leave(ana, ana.crawlId) : await j.deleteMe(ana));

        expect(await j.members(ana.crawlId)).toEqual([
          { person_id: cene.personId, is_admin: true },
        ]);
        expect(await cenes.names()).toEqual(['Borut']);
        if (goes === 'leave') {
          // The admin who left had them, and her device, reading on, has them no more.
          expect(await anas.names()).toEqual([]);
        }
      }
    });

    it('an admin who leaves while another admin stays loses them, and the other keeps them', async () => {
      const { ana, cene } = await crew();
      ok(await j.makeAdmin(ana, ana.crawlId, cene.personId));
      const borut = await j.person('Borut');
      await j.asked(borut, ana);
      const anas = reader(ana, ana.crawlId);
      const cenes = reader(cene, ana.crawlId);
      expect(await anas.names()).toEqual(['Borut']);
      expect(await cenes.names()).toEqual(['Borut']);

      ok(await j.leave(ana, ana.crawlId));

      expect(await anas.names()).toEqual([]);
      expect(await cenes.names()).toEqual(['Borut']);
    });

    it('writes them again in the order they were asked, to the crawl’s feed only', async () => {
      const { ana, cene } = await crew();
      // IDs made in the other order than the asking.
      const [later, earlier] = [uuidV7(), uuidV7()].sort().reverse() as [string, string];
      const borut = await j.person('Borut');
      const erik = await j.person('Erik');
      ok(await j.ask(borut, ana.code, earlier));
      clock.advance(1);
      ok(await j.ask(erik, ana.code, later));
      const before = (await j.crawlFeed(ana.crawlId)).length;
      const feedsBefore = [await j.personFeed(borut), await j.personFeed(erik)];

      ok(await j.makeAdmin(ana, ana.crawlId, cene.personId));
      ok(await j.stepDown(cene, ana.crawlId));

      const written = (await j.crawlFeed(ana.crawlId)).slice(before);
      expect(written.map(({ kind, record_id, record }) => [kind, record_id, record?.name])).toEqual(
        [
          ['member', cene.personId, 'Cene'],
          ['join-request', earlier, 'Borut'],
          ['join-request', later, 'Erik'],
          ['member', cene.personId, 'Cene'],
          ['join-request', earlier, undefined],
          ['join-request', earlier, 'Borut'],
          ['join-request', later, undefined],
          ['join-request', later, 'Erik'],
        ],
      );
      expect([await j.personFeed(borut), await j.personFeed(erik)]).toEqual(feedsBefore);
    });

    it('asking with the ID of a request that is gone brings nobody its old records', async () => {
      const { ana, cene, dora } = await crew();
      ok(await j.settings(ana, ana.crawlId, { letsIn: 'members' }));
      // Dora, removed earlier, asks and cancels: Cene was never sent her request, only its ID.
      const requestId = await j.asked(dora, ana);
      ok(await j.cancel(dora, requestId));
      // Someone else asks with that ID, and any member may answer them.
      const erik = await j.person('Erik');
      ok(await j.ask(erik, ana.code, requestId));

      for (const one of [cene, ana]) {
        expect(await reader(one, ana.crawlId).names()).toEqual(['Erik']);
        const last = await feedSeq(ana.crawlId);
        for (let after = 0; after <= last; after++) {
          const got = await page(one, ana.crawlId, after);
          const records = got.changes.filter((change) => change.kind === 'join-request');
          for (const { record } of records) {
            if (record) expect(record).toMatchObject({ name: 'Erik', removedEarlier: false });
          }
        }
      }
    });

    it('of a request that waits, only its newest record is sent: not an older name', async () => {
      const { ana } = await crew();
      const borut = await j.person('Borut');
      await j.asked(borut, ana);
      await setName(borut, 'Bor');

      expect(await reader(ana, ana.crawlId).names()).toEqual(['Bor']);
      expect(JSON.stringify(await page(ana, ana.crawlId, 0))).not.toContain('Borut');
    });

    it('the end takes every request from every device', async () => {
      const { ana, cene } = await crew();
      ok(await j.settings(ana, ana.crawlId, { letsIn: 'members' }));
      const borut = await j.person('Borut');
      await j.asked(borut, ana);
      const cenes = reader(cene, ana.crawlId);
      expect(await cenes.names()).toEqual(['Borut']);

      ok(await j.end(ana, ana.crawlId));

      expect(await cenes.names()).toEqual([]);
      for (const one of [ana, cene]) await expectNoRequest(one, ana.crawlId, 'all', ['Borut']);
    });

    it('writing the requests again holds no row but the crawl’s: it runs beside an ask, with no deadlock', async () => {
      const { ana, cene } = await crew();
      const borut = await j.person('Borut');
      const erik = await j.person('Erik');
      await j.asked(borut, ana);
      const crawlRow = await holdTransaction(ds);
      held.push(crawlRow);
      await crawlRow.lockCrawl(ana.crawlId);

      const making = Promise.resolve(j.makeAdmin(ana, ana.crawlId, cene.personId));
      await waitForWaiting(ds, /crawls/, 1);
      const asking = Promise.resolve(j.ask(erik, ana.code));
      await waitForWaiting(ds, /crawls/, 2);
      const naming = Promise.resolve(j.push(borut, [{ type: 'set-name', name: 'Bor' }]));
      await waitForWaiting(ds, /crawls/, 3);
      await crawlRow.release();

      for (const res of await Promise.all([making, asking, naming])) ok(res);
      expect(await reader(cene, ana.crawlId).names()).toEqual(['Bor', 'Erik']);
      expectGapless(await j.crawlFeed(ana.crawlId));
      expect(warnings.filter((one) => /deadlock/i.test(one))).toEqual([]);
    });
  });

  describe('the look-up and someone who was removed', () => {
    const misses = async (device: TestDevice): Promise<number> =>
      (await ds.query('SELECT invite_misses FROM devices WHERE id = $1', [device.deviceId]))[0]
        .invite_misses;

    it('answers them exactly as for a code no crawl has, and counts it the same', async () => {
      const { ana, dora } = await crew();

      const wrong = await lookUp(dora, 'ZZZZZZ');
      const removed = await lookUp(dora, ana.code);

      expect(wrong.status).toBe(404);
      expect(removed.status).toBe(wrong.status);
      expect(removed.body).toEqual(wrong.body);
      expect(await misses(dora)).toBe(2);
      // Ten tries and the device is stopped, whichever of the two they were.
      for (let n = 2; n < INVITE_MISSES_MAX; n++) {
        expect((await lookUp(dora, ana.code)).status).toBe(404);
      }
      expect((await lookUp(dora, ana.code)).status).toBe(429);
      expect((await lookUp(dora, 'ZZZZZZ')).status).toBe(429);
    });

    it('still shows the crawl to someone who left, and to anyone else', async () => {
      const { ana, cene } = await crew();
      ok(await j.leave(cene, ana.crawlId));
      const stranger = await j.person('Erik');

      for (const one of [cene, stranger]) {
        const res = await lookUp(one, ana.code);
        expect(res.status).toBe(200);
        expect(res.body.crawl).toMatchObject({ startedByName: 'Ana', memberCount: 1 });
        expect(await misses(one)).toBe(0);
      }
    });

    it('they can still ask with the code, and once an admin lets them back in the look-up shows the crawl', async () => {
      const { ana, dora } = await crew();

      const requestId = uuidV7();
      const asked = await j.ask(dora, ana.code, requestId);

      expect(asked.status).toBe(200);
      expect(asked.body.request).toMatchObject({ status: 'waiting', answeredBy: 'admins' });
      // Every try of theirs with the code is counted, as a wrong code is: an ask that leaves a
      // request too.
      expect(await misses(dora)).toBe(1);
      expect((await lookUp(dora, ana.code)).status).toBe(404);
      expect(await misses(dora)).toBe(2);

      ok(await j.answer(ana, ana.crawlId, requestId, 'let-in'));
      expect((await lookUp(dora, ana.code)).status).toBe(200);
    });
  });

  describe('a request’s last record', () => {
    it('repeats the card its person holds: not the crawl’s name, starter or member count of that moment', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      const cene = await j.person('Cene');
      const declinedId = await j.asked(borut, ana);
      const endedId = await j.asked(cene, ana);
      const card = { crawlName: null, startedByName: 'Ana', memberCount: 1, code: ana.code };
      await j.letIn(ana, await j.person('Dora'));
      ok(await j.settings(ana, ana.crawlId, { name: 'Friday' }));
      await setName(ana, 'Anamarija');

      ok(await j.answer(ana, ana.crawlId, declinedId, 'decline'));
      expect((await j.personFeed(borut)).at(-1)!.record).toMatchObject({
        id: declinedId,
        status: 'declined',
        ...card,
      });
      ok(await j.end(ana, ana.crawlId));
      expect((await j.personFeed(cene)).at(-1)!.record).toMatchObject({
        id: endedId,
        status: 'ended',
        ...card,
      });
      for (const one of [borut, cene]) {
        const text = JSON.stringify(await j.personFeed(one));
        expect(text).not.toContain('Friday');
        expect(text).not.toContain('Anamarija');
      }
    });

    it('repeats the card as "Who lets people in" last wrote it', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      const requestId = await j.asked(borut, ana);
      ok(await j.settings(ana, ana.crawlId, { name: 'Friday', letsIn: 'members' }));
      ok(await j.settings(ana, ana.crawlId, { name: 'Saturday' }));

      ok(await j.answer(ana, ana.crawlId, requestId, 'decline'));

      expect((await j.personFeed(borut)).at(-1)!.record).toMatchObject({
        status: 'declined',
        crawlName: 'Friday',
        answeredBy: 'members',
      });
    });

    it('the ended record of a crawl that went with its last member says nothing of how it went', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      const requestId = await j.asked(borut, ana);

      ok(await j.leave(ana, ana.crawlId));

      expect((await j.personFeed(borut)).at(-1)!.record).toMatchObject({
        id: requestId,
        status: 'ended',
        memberCount: 1,
        startedByName: 'Ana',
      });
    });
  });

  describe('the starter’s name', () => {
    const shown = async (device: SignedIn, code: string): Promise<string | null> => {
      const res = await lookUp(device, code);
      ok(res);
      return res.body.crawl.startedByName as string | null;
    };
    const lastDetails = async (crawlId: string) =>
      (await j.crawlFeed(crawlId)).filter((change) => change.kind === 'crawl-details').at(-1)!
        .record;

    it('follows the starter while they are in the crawl', async () => {
      const ana = await j.adminWithCrawl();
      const stranger = await j.person('Erik');

      await setName(ana, 'Anamarija');

      expect(await shown(stranger, ana.code)).toBe('Anamarija');
      expect((await j.ask(stranger, ana.code)).body.request).toMatchObject({
        startedByName: 'Anamarija',
      });
    });

    for (const how of ['left', 'was removed'] as const) {
      it(`stays as it was once the starter ${how}: in the look-up, the join card and the details`, async () => {
        const ana = await j.adminWithCrawl();
        const cene = await j.person('Cene');
        await j.letIn(ana, cene);
        if (how === 'left') {
          ok(await j.leave(ana, ana.crawlId));
        } else {
          ok(await j.makeAdmin(ana, ana.crawlId, cene.personId));
          ok(await j.stepDown(ana, ana.crawlId));
          await j.removed(cene, ana.crawlId, ana);
        }

        await setName(ana, 'Someone else');

        const stranger = await j.person('Erik');
        expect(await shown(stranger, ana.code)).toBe('Ana');
        const asked = await j.ask(stranger, ana.code);
        expect(asked.body.request).toMatchObject({ startedByName: 'Ana' });
        ok(await j.settings(cene, ana.crawlId, { letsIn: 'members' }));
        expect(await lastDetails(ana.crawlId)).toMatchObject({ startedByName: 'Ana' });
        expect((await j.personFeed(stranger)).at(-1)!.record).toMatchObject({
          status: 'waiting',
          startedByName: 'Ana',
        });
        ok(await j.end(cene, ana.crawlId));
        expect(await lastDetails(ana.crawlId)).toMatchObject({ startedByName: 'Ana' });
        for (const feed of [await j.crawlFeed(ana.crawlId), await j.personFeed(stranger)]) {
          expect(JSON.stringify(feed)).not.toContain('Someone else');
        }
      });
    }

    it('is theirs again when the starter is let back in, and the members are told', async () => {
      const ana = await j.adminWithCrawl();
      const cene = await j.person('Cene');
      await j.letIn(ana, cene);
      ok(await j.leave(ana, ana.crawlId));
      await setName(ana, 'Anamarija');
      const requestId = await j.asked(ana, { ...ana, code: ana.code });
      const before = (await j.crawlFeed(ana.crawlId)).length;

      ok(await j.answer(cene, ana.crawlId, requestId, 'let-in'));

      expect((await j.crawlFeed(ana.crawlId)).slice(before)).toMatchObject([
        { kind: 'member', record: { name: 'Anamarija' } },
        { kind: 'join-request', record: null },
        { kind: 'crawl-details', record: { startedByName: 'Anamarija' } },
      ]);
      expect(await shown(await j.person('Erik'), ana.code)).toBe('Anamarija');
      // And it follows them again.
      await setName(ana, 'Anka');
      expect(await shown(await j.person('Filip'), ana.code)).toBe('Anka');
    });

    it('a starter who went and is in another crawl: their new name reaches that one only', async () => {
      for (const how of ['left', 'ended'] as const) {
        await ds.query('TRUNCATE persons, crawls CASCADE');
        const ana = await j.adminWithCrawl();
        const cene = await j.person('Cene');
        await j.letIn(ana, cene);
        ok(how === 'left' ? await j.leave(ana, ana.crawlId) : await j.end(ana, ana.crawlId));
        const second = uuidV7();
        j.accepted(await j.push(ana, [{ type: 'start-crawl', crawlId: second }]));

        await setName(ana, 'Anamarija');

        expect(
          await ds.query('SELECT id, started_by_name FROM crawls ORDER BY started_by_name'),
        ).toEqual([
          { id: ana.crawlId, started_by_name: 'Ana' },
          { id: second, started_by_name: 'Anamarija' },
        ]);
      }
    });

    it('a member who did not start the crawl takes a new name: the starter’s stays', async () => {
      const ana = await j.adminWithCrawl();
      const cene = await j.person('Cene');
      await j.letIn(ana, cene);

      await setName(cene, 'Someone else');

      expect(await shown(await j.person('Erik'), ana.code)).toBe('Ana');
    });

    it('a starter let back in with the name they had: no details are written again', async () => {
      const ana = await j.adminWithCrawl();
      const cene = await j.person('Cene');
      await j.letIn(ana, cene);
      ok(await j.leave(ana, ana.crawlId));
      const requestId = await j.asked(ana, ana);
      const before = (await j.crawlFeed(ana.crawlId)).length;

      ok(await j.answer(cene, ana.crawlId, requestId, 'let-in'));

      expect((await j.crawlFeed(ana.crawlId)).slice(before).map((change) => change.kind)).toEqual([
        'member',
        'join-request',
      ]);
    });

    it('a name the starter takes in one crawl does not reach a crawl they ended', async () => {
      const ana = await j.adminWithCrawl();
      ok(await j.end(ana, ana.crawlId));

      await setName(ana, 'Anamarija');

      expect(await ds.query('SELECT started_by_name FROM crawls')).toEqual([
        { started_by_name: 'Ana' },
      ]);
    });
  });

  describe('"Delete my data" and the person’s name', () => {
    const everyCrawlChange = async (): Promise<string> =>
      JSON.stringify(await ds.query('SELECT record FROM crawl_changes'));

    it('takes the name out of everything the feeds of crawls hold, with no number changed', async () => {
      // Borut: a member of Ana's crawl, with two names; declined in Cene's; cancelled in Dora's;
      // and the starter of a crawl of his own that ended with Eva still in it.
      const own = await j.adminWithCrawl('Borut');
      const eva = await j.person('Eva');
      await j.letIn(own, eva);
      ok(await j.end(own, own.crawlId));
      const cene = await j.adminWithCrawl('Cene');
      const dora = await j.adminWithCrawl('Dora');
      ok(await j.answer(cene, cene.crawlId, await j.asked(own, cene), 'decline'));
      ok(await j.cancel(own, await j.asked(own, dora)));
      const ana = await j.adminWithCrawl('Ana');
      await j.letIn(ana, own);
      await setName(own, 'Borutko');
      const crawls = [own.crawlId, cene.crawlId, dora.crawlId, ana.crawlId];
      const before = await Promise.all(crawls.map((id) => j.crawlFeed(id)));
      expect(await everyCrawlChange()).toContain('Borut');

      expect((await j.deleteMe(own)).status).toBe(204);

      expect(await everyCrawlChange()).not.toContain('Borut');
      const after = await Promise.all(crawls.map((id) => j.crawlFeed(id)));
      // Every change that was there is there, under its number; only names differ.
      after.forEach((feed, i) => {
        expectGapless(feed);
        expect(
          feed
            .slice(0, before[i]!.length)
            .map(({ seq, kind, record_id }) => [seq, kind, record_id]),
        ).toEqual(before[i]!.map(({ seq, kind, record_id }) => [seq, kind, record_id]));
        expect(feed.slice(0, before[i]!.length).map((change) => change.record === null)).toEqual(
          before[i]!.map((change) => change.record === null),
        );
      });
      // What is appended tells the devices that hold the older records.
      expect(after[3]!.slice(before[3]!.length)).toMatchObject([
        { kind: 'member', record_id: own.personId, record: null },
      ]);
      expect(after[0]!.slice(before[0]!.length)).toMatchObject([
        { kind: 'member', record_id: own.personId, record: null },
        { kind: 'member', record_id: eva.personId, record: { isAdmin: true } },
        { kind: 'crawl-details', record: { startedByName: null, inviteCode: null } },
      ]);
      expect(after[1]).toHaveLength(before[1]!.length);
      expect(after[2]).toHaveLength(before[2]!.length);
      // Nobody else's name went with it: not a member's, and not another starter's.
      for (const [crawlId, starter] of [
        [ana.crawlId, 'Ana'],
        [cene.crawlId, 'Cene'],
        [dora.crawlId, 'Dora'],
      ] as const) {
        const feed = await j.crawlFeed(crawlId);
        expect(feed.filter((change) => change.kind === 'member')[0]!.record).toMatchObject({
          name: starter,
        });
        for (const change of feed.filter((one) => one.kind === 'crawl-details')) {
          expect(change.record).toMatchObject({ startedByName: starter });
        }
      }
      expect(await everyCrawlChange()).toContain('Eva');
      // What a member is sent from the start has no trace of the name.
      for (const [reader, crawlId] of [
        [ana, ana.crawlId],
        [eva, own.crawlId],
        [cene, cene.crawlId],
      ] as const) {
        expect(JSON.stringify(await page(reader, crawlId, 0))).not.toContain('Borut');
      }
    });

    it('a waiting person’s card is not written again with the name of a starter who is gone', async () => {
      const ana = await j.adminWithCrawl();
      const cene = await j.person('Cene');
      await j.letIn(ana, cene);
      const borut = await j.person('Borut');
      const requestId = await j.asked(borut, ana);

      expect((await j.deleteMe(ana)).status).toBe(204);
      ok(await j.answer(cene, ana.crawlId, requestId, 'decline'));

      expect((await j.personFeed(borut)).at(-1)!.record).toMatchObject({
        status: 'declined',
        startedByName: null,
      });
    });

    it('the starter and last member of an ended crawl that someone left: the leaver is told', async () => {
      const ana = await j.adminWithCrawl();
      const cene = await j.person('Cene');
      await j.letIn(ana, cene);
      ok(await j.leave(cene, ana.crawlId));
      ok(await j.end(ana, ana.crawlId));
      const before = (await j.crawlFeed(ana.crawlId)).length;

      expect((await j.deleteMe(ana)).status).toBe(204);

      expect((await j.crawlFeed(ana.crawlId)).slice(before)).toMatchObject([
        { kind: 'member', record_id: ana.personId, record: null },
        { kind: 'crawl-details', record: { startedByName: null, inviteCode: null } },
      ]);
      expect(JSON.stringify(await page(cene, ana.crawlId, 0))).not.toContain('Ana');
    });

    it('holds the row of a crawl the person only ever asked to join', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      ok(await j.cancel(borut, await j.asked(borut, ana)));
      const crawlRow = await holdTransaction(ds);
      held.push(crawlRow);
      await crawlRow.lockCrawl(ana.crawlId);

      const deleting = Promise.resolve(j.deleteMe(borut));
      await waitForWaiting(ds, /crawls/, 1);
      await crawlRow.release();

      expect((await deleting).status).toBe(204);
      expect(await everyCrawlChange()).not.toContain('Borut');
      expect(warnings.filter((one) => /deadlock/i.test(one))).toEqual([]);
    });
  });
});
