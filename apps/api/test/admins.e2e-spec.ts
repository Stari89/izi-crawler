import { apiErrorSchema } from '@izi-crawler/shared';
import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import type { DataSource } from 'typeorm';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import { type TestDevice, uuidV7 } from './support/device.js';
import { type Admin, type SignedIn, expectGapless, joining } from './support/joining.js';

describe('admins: making one, and stepping down', () => {
  let app: INestApplication;
  let ds: DataSource;
  let clock: FakeClock;
  const j = joining(() => ({ app, ds, clock }));

  beforeAll(async () => {
    ({ app, ds, clock } = await bootTestApp());
  });
  afterAll(async () => {
    await app.close();
    restoreDbName();
  });
  beforeEach(async () => {
    await ds.query('TRUNCATE persons, crawls CASCADE');
  });

  const NOT_FOUND = { statusCode: 404, code: 'crawl_not_found', message: 'No such crawl' };
  const code = (res: Response) => [res.status, (res.body as { code?: string }).code];
  const ok = (res: Response): void => {
    if (res.status !== 200) throw new Error(`${res.status} ${JSON.stringify(res.body)}`);
  };

  /** Ana's crawl with Borut and Cene let in, a minute apart, in that order. */
  async function crawlOfThree(): Promise<{ ana: Admin; borut: SignedIn; cene: SignedIn }> {
    const ana = await j.adminWithCrawl();
    const borut = await j.person('Borut');
    const cene = await j.person('Cene');
    clock.advance(60);
    await j.letIn(ana, borut);
    clock.advance(60);
    await j.letIn(ana, cene);
    clock.advance(60);
    return { ana, borut, cene };
  }

  /** Every feed and every table of the crawl, to show that a call changed nothing. */
  async function everything(crawlId: string, ...devices: TestDevice[]) {
    return {
      crawl: await j.crawlFeed(crawlId),
      persons: await Promise.all(devices.map((device) => j.personFeed(device))),
      members: await j.members(crawlId),
      past: await ds.query('SELECT * FROM crawl_past_members WHERE crawl_id = $1', [crawlId]),
    };
  }

  const admins = async (crawlId: string): Promise<string[]> =>
    (await j.members(crawlId)).filter((m) => m.is_admin).map((m) => m.person_id);

  describe('make admin', () => {
    it('makes a member an admin: the row, and their record in the crawl’s feed only', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      const crawlBefore = await j.crawlFeed(ana.crawlId);
      const persons = [
        await j.personFeed(ana),
        await j.personFeed(borut),
        await j.personFeed(cene),
      ];
      const joinedAt = crawlBefore.find(
        (c) => c.kind === 'member' && c.record_id === cene.personId,
      )!.record!.joinedAt;

      const res = await j.makeAdmin(ana, ana.crawlId, cene.personId);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({});
      expect(await admins(ana.crawlId)).toEqual([ana.personId, cene.personId]);
      const crawlAfter = await j.crawlFeed(ana.crawlId);
      expect(crawlAfter.slice(0, crawlBefore.length)).toEqual(crawlBefore);
      expect(crawlAfter.slice(crawlBefore.length)).toEqual([
        {
          seq: String(crawlBefore.length + 1),
          kind: 'member',
          record_id: cene.personId,
          record: {
            crawlId: ana.crawlId,
            personId: cene.personId,
            name: 'Cene',
            isAdmin: true,
            joinedAt,
          },
        },
      ]);
      expect([
        await j.personFeed(ana),
        await j.personFeed(borut),
        await j.personFeed(cene),
      ]).toEqual(persons);
      expectGapless(crawlAfter);
      // What every member's device is sent, through the wire's schema.
      for (const member of [ana, borut, cene]) {
        expect((await j.pull(member, ana.crawlId, crawlBefore.length)).crawl).toMatchObject({
          status: 'ok',
          changes: [{ kind: 'member', id: cene.personId, record: { name: 'Cene', isAdmin: true } }],
        });
      }
    });

    it('the new admin is one among equals: settings, answers, removing, ending', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      const dora = await j.person('Dora');
      const requestId = await j.asked(dora, ana);
      ok(await j.makeAdmin(ana, ana.crawlId, cene.personId));

      expect((await j.settings(cene, ana.crawlId, { name: 'Cene’s' })).status).toBe(200);
      expect((await j.answer(cene, ana.crawlId, requestId, 'let-in')).status).toBe(200);
      expect((await j.remove(cene, ana.crawlId, borut.personId)).status).toBe(200);
      expect((await j.makeAdmin(cene, ana.crawlId, dora.personId)).status).toBe(200);
      expect((await j.end(cene, ana.crawlId)).status).toBe(200);
    });

    it('sent twice, or for someone who is an admin already, changes nothing', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      ok(await j.makeAdmin(ana, ana.crawlId, cene.personId));
      const before = await everything(ana.crawlId, ana, borut, cene);

      for (const [caller, target] of [
        [ana, cene],
        [cene, ana],
        [ana, ana],
      ] as const) {
        const res = await j.makeAdmin(caller, ana.crawlId, target.personId);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({});
      }
      expect(await everything(ana.crawlId, ana, borut, cene)).toEqual(before);
    });

    it('is refused: from outside 404, a target who is not in the crawl, a caller who is no admin', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      const dora = await j.person('Dora');
      await j.letIn(ana, dora);
      const left = await j.person('Left');
      await j.letIn(ana, left);
      ok(await j.leave(left, ana.crawlId));
      await j.removed(ana, ana.crawlId, dora);
      const stranger = await j.person('Stranger');
      const before = await everything(ana.crawlId, ana, borut, cene, dora, left);

      for (const caller of [stranger, dora, left]) {
        for (const target of [borut.personId, caller.personId, 'no-id']) {
          const res = await j.makeAdmin(caller, ana.crawlId, target);
          expect(res.status).toBe(404);
          expect(res.body).toEqual(NOT_FOUND);
        }
      }
      for (const target of [stranger.personId, dora.personId, left.personId, uuidV7(), 'no-id']) {
        expect(code(await j.makeAdmin(ana, ana.crawlId, target))).toEqual([409, 'member_gone']);
        expect(code(await j.makeAdmin(borut, ana.crawlId, target))).toEqual([409, 'member_gone']);
      }
      expect(code(await j.makeAdmin(borut, ana.crawlId, cene.personId))).toEqual([
        403,
        'not_admin',
      ]);
      expect(apiErrorSchema.parse((await j.makeAdmin(ana, ana.crawlId, uuidV7())).body)).toEqual({
        statusCode: 409,
        code: 'member_gone',
        message: 'This person is not in the crawl any more',
      });
      expect(code(await j.makeAdmin(borut, ana.crawlId, borut.personId))).toEqual([
        403,
        'not_admin',
      ]);
      // Also for a target who is an admin already: no 200 for someone who may not make one.
      expect(code(await j.makeAdmin(borut, ana.crawlId, ana.personId))).toEqual([403, 'not_admin']);
      for (const crawlId of [uuidV7(), 'no-id']) {
        const res = await j.makeAdmin(ana, crawlId, borut.personId);
        expect(res.status).toBe(404);
        expect(res.body).toEqual(NOT_FOUND);
      }
      expect(await everything(ana.crawlId, ana, borut, cene, dora, left)).toEqual(before);
    });

    it('is not for a crawl that has ended, and someone outside cannot tell it has', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      const stranger = await j.person('Stranger');
      ok(await j.end(ana, ana.crawlId));
      const before = await everything(ana.crawlId, ana, borut, cene);

      expect(code(await j.makeAdmin(ana, ana.crawlId, borut.personId))).toEqual([
        409,
        'crawl_ended',
      ]);
      expect(code(await j.makeAdmin(borut, ana.crawlId, cene.personId))).toEqual([
        409,
        'crawl_ended',
      ]);
      // The end comes before what is wrong with the target.
      for (const target of [uuidV7(), 'no-id']) {
        expect(code(await j.makeAdmin(ana, ana.crawlId, target))).toEqual([409, 'crawl_ended']);
      }
      expect(code(await j.stepDown(ana, ana.crawlId))).toEqual([409, 'crawl_ended']);
      expect(code(await j.stepDown(borut, ana.crawlId))).toEqual([409, 'crawl_ended']);
      for (const res of [
        await j.makeAdmin(stranger, ana.crawlId, borut.personId),
        await j.stepDown(stranger, ana.crawlId),
      ]) {
        expect(res.status).toBe(404);
        expect(res.body).toEqual(NOT_FOUND);
      }
      expect(await everything(ana.crawlId, ana, borut, cene)).toEqual(before);
    });
  });

  describe('step down', () => {
    it('an admin with another admin beside them becomes a plain member', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      ok(await j.makeAdmin(ana, ana.crawlId, cene.personId));
      const crawlBefore = await j.crawlFeed(ana.crawlId);
      const persons = [
        await j.personFeed(ana),
        await j.personFeed(borut),
        await j.personFeed(cene),
      ];

      const res = await j.stepDown(ana, ana.crawlId);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({});
      expect(await admins(ana.crawlId)).toEqual([cene.personId]);
      expect((await j.members(ana.crawlId)).map((m) => m.person_id)).toEqual([
        ana.personId,
        borut.personId,
        cene.personId,
      ]);
      expect((await j.crawlFeed(ana.crawlId)).slice(crawlBefore.length)).toMatchObject([
        {
          kind: 'member',
          record_id: ana.personId,
          record: { personId: ana.personId, name: 'Ana', isAdmin: false },
        },
      ]);
      expect([
        await j.personFeed(ana),
        await j.personFeed(borut),
        await j.personFeed(cene),
      ]).toEqual(persons);

      expect((await j.pull(borut, ana.crawlId, crawlBefore.length)).crawl).toMatchObject({
        status: 'ok',
        changes: [{ kind: 'member', id: ana.personId, record: { name: 'Ana', isAdmin: false } }],
      });

      // They are a plain member in every call from now.
      expect(code(await j.end(ana, ana.crawlId))).toEqual([403, 'not_admin']);
      expect(code(await j.settings(ana, ana.crawlId, { name: 'Mine' }))).toEqual([
        403,
        'not_admin',
      ]);
      expect(code(await j.remove(ana, ana.crawlId, borut.personId))).toEqual([403, 'not_admin']);
      expect(code(await j.makeAdmin(ana, ana.crawlId, ana.personId))).toEqual([403, 'not_admin']);
      // And can be removed like one.
      expect((await j.remove(cene, ana.crawlId, ana.personId)).status).toBe(200);
    });

    it('sent twice, or by someone who is no admin, changes nothing', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      ok(await j.makeAdmin(ana, ana.crawlId, cene.personId));
      ok(await j.stepDown(ana, ana.crawlId));
      const before = await everything(ana.crawlId, ana, borut, cene);

      for (const caller of [ana, borut]) {
        const res = await j.stepDown(caller, ana.crawlId);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({});
      }
      expect(await everything(ana.crawlId, ana, borut, cene)).toEqual(before);
    });

    it('the only admin cannot: alone in the crawl, or with plain members beside them', async () => {
      const alone = await j.adminWithCrawl('Eva');
      const refused = await j.stepDown(alone, alone.crawlId);
      expect(apiErrorSchema.parse(refused.body)).toEqual({
        statusCode: 409,
        code: 'only_admin',
        message: 'You are the only admin. Make someone else one first',
      });
      expect(await admins(alone.crawlId)).toEqual([alone.personId]);

      const { ana, borut, cene } = await crawlOfThree();
      const before = await everything(ana.crawlId, ana, borut, cene);
      expect(code(await j.stepDown(ana, ana.crawlId))).toEqual([409, 'only_admin']);
      expect(await everything(ana.crawlId, ana, borut, cene)).toEqual(before);
    });

    it('of two admins the second to step down is the only one by then', async () => {
      const { ana, cene } = await crawlOfThree();
      ok(await j.makeAdmin(ana, ana.crawlId, cene.personId));

      expect((await j.stepDown(cene, ana.crawlId)).status).toBe(200);
      expect(code(await j.stepDown(ana, ana.crawlId))).toEqual([409, 'only_admin']);
      expect(await admins(ana.crawlId)).toEqual([ana.personId]);
    });

    it('from outside is 404, for a crawl that is there and one that is not', async () => {
      const { ana, borut } = await crawlOfThree();
      const stranger = await j.person('Stranger');
      await j.removed(ana, ana.crawlId, borut);

      for (const caller of [stranger, borut]) {
        for (const crawlId of [ana.crawlId, uuidV7(), 'no-id']) {
          const res = await j.stepDown(caller, crawlId);
          expect(res.status).toBe(404);
          expect(res.body).toEqual(NOT_FOUND);
        }
      }
    });
  });

  describe('a crawl with members always has an admin', () => {
    it('someone with no name is made an admin, and their record has no name', async () => {
      const { ana, borut } = await crawlOfThree();
      await ds.query('UPDATE persons SET name = NULL WHERE id = $1', [borut.personId]);
      const before = (await j.crawlFeed(ana.crawlId)).length;

      ok(await j.makeAdmin(ana, ana.crawlId, borut.personId));

      expect((await j.pull(ana, ana.crawlId, before)).crawl).toMatchObject({
        status: 'ok',
        changes: [{ kind: 'member', id: borut.personId, record: { name: null, isAdmin: true } }],
      });
    });

    it('an admin made by another stays one when the first leaves, and nobody else is made one', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      ok(await j.makeAdmin(ana, ana.crawlId, cene.personId));

      ok(await j.leave(ana, ana.crawlId));

      expect(await admins(ana.crawlId)).toEqual([cene.personId]);
      expect((await j.members(ana.crawlId)).map((m) => m.person_id)).toEqual([
        borut.personId,
        cene.personId,
      ]);
    });

    it('the one who stepped down gets the role back when the last admin leaves and they joined first', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      ok(await j.makeAdmin(ana, ana.crawlId, cene.personId));
      ok(await j.stepDown(ana, ana.crawlId));

      ok(await j.leave(cene, ana.crawlId));

      expect(await admins(ana.crawlId)).toEqual([ana.personId]);
      expect((await j.members(ana.crawlId)).map((m) => m.person_id)).toEqual([
        ana.personId,
        borut.personId,
      ]);
    });

    it('the last admin, who cannot step down and cannot be removed, passes the role on by leaving', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      expect(code(await j.stepDown(ana, ana.crawlId))).toEqual([409, 'only_admin']);
      expect(code(await j.remove(ana, ana.crawlId, ana.personId))).toEqual([
        403,
        'target_is_admin',
      ]);
      expect(code(await j.remove(borut, ana.crawlId, ana.personId))).toEqual([
        403,
        'target_is_admin',
      ]);

      ok(await j.leave(ana, ana.crawlId));

      expect(await admins(ana.crawlId)).toEqual([borut.personId]);
      expect((await j.remove(borut, ana.crawlId, cene.personId)).status).toBe(200);
    });
  });
});
