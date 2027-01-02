import {
  apiErrorSchema,
  INVITE_MISS_WINDOW_SECONDS,
  JOIN_REQUESTS_WAITING_MAX,
} from '@izi-crawler/shared';
import type { INestApplication } from '@nestjs/common';
import request, { type Response } from 'supertest';
import type { DataSource } from 'typeorm';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import { type TestDevice, uuidV7 } from './support/device.js';
import { type Admin, type SignedIn, expectGapless, joining } from './support/joining.js';

describe('removing a member', () => {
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

  const iso = (date: Date) => date.toISOString();
  const NOT_FOUND = { statusCode: 404, code: 'crawl_not_found', message: 'No such crawl' };
  const code = (res: Response) => [res.status, (res.body as { code?: string }).code];
  const as = (device: SignedIn, req: request.Test) =>
    req.set('Authorization', `Bearer ${device.token}`);

  const past = (
    crawlId: string,
  ): Promise<{ person_id: string; how: string; at: Date; feed_seq_at: string }[]> =>
    ds.query(
      'SELECT person_id, how, at, feed_seq_at FROM crawl_past_members WHERE crawl_id = $1 ORDER BY at, person_id',
      [crawlId],
    );
  const feedSeq = async (crawlId: string): Promise<number> =>
    Number((await ds.query('SELECT feed_seq FROM crawls WHERE id = $1', [crawlId]))[0].feed_seq);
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
      past: await past(crawlId),
      requests: await j.requestRows(crawlId),
    };
  }

  const REQUEST_KEYS = [
    'answeredBy',
    'askedAt',
    'code',
    'crawlId',
    'crawlName',
    'crawlStartedAt',
    'id',
    'memberCount',
    'startedByName',
    'status',
  ];

  /**
   * The rule for someone who was removed: from the removal on they have nothing of the crawl.
   * Its feed is `unavailable` from any position, every call on it is the 404 of a crawl that does
   * not exist, a check-in of theirs is refused as a stranger's and writes nothing, and what their
   * own feed has gained since the removal is nothing but records of a
   * request of their own, with the keys any requester gets. Until they are let back in such a
   * record says of the crawl what their removal said and no more: the name it had then and its
   * start, nobody who started it and no count of members. `since` is the length of their feed
   * right after the removal; `strangers` are people whose IDs and names they never had.
   */
  async function expectNothingMore(
    removed: SignedIn,
    crawlId: string,
    since: number,
    strangers: { device: TestDevice; name: string }[] = [],
  ): Promise<void> {
    for (const after of [0, 1, 3, 1000]) {
      const res = await as(removed, request(app.getHttpServer()).post('/sync/pull')).send({
        person: { after: 0 },
        crawls: [{ crawlId, after }],
      });
      expect(res.status).toBe(200);
      expect(res.body.crawls).toEqual([{ crawlId, status: 'unavailable' }]);
      type Sent = { kind: string; record?: Record<string, unknown> };
      const changes = res.body.person.changes as Sent[];
      const removal = changes
        .slice(0, since)
        .findLast((one) => one.kind === 'removal' && one.record?.crawlId === crawlId)!.record!;
      for (const change of changes.slice(since)) {
        expect(change.kind).toBe('join-request');
        if (!change.record) continue;
        expect(Object.keys(change.record).sort()).toEqual(REQUEST_KEYS);
        if (change.record.crawlId !== crawlId || change.record.status === 'let-in') continue;
        expect(change.record).toMatchObject({
          crawlName: removal.crawlName,
          crawlStartedAt: removal.crawlStartedAt,
          startedByName: null,
          memberCount: 0,
          answeredBy: 'admins',
        });
      }
      const text = JSON.stringify(res.body);
      for (const stranger of strangers) {
        expect(text).not.toContain(stranger.device.personId);
        expect(text).not.toContain(stranger.name);
      }
    }
    for (const id of [crawlId, uuidV7()]) {
      for (const res of [
        await j.end(removed, id),
        await j.leave(removed, id),
        await j.settings(removed, id, { letsIn: 'members' }),
        await j.answer(removed, id, uuidV7(), 'let-in'),
        await j.remove(removed, id, removed.personId),
        await j.remove(removed, id, uuidV7()),
        await j.makeAdmin(removed, id, removed.personId),
        await j.stepDown(removed, id),
      ]) {
        expect(res.status).toBe(404);
        expect(res.body).toEqual(NOT_FOUND);
      }
    }
    // A check-in of theirs, whenever it was made, is a stranger's.
    await j.expectCheckInRefused(removed, crawlId);
  }

  describe('the call', () => {
    it('takes the member out: the rows, one gone in the crawl’s feed, and two changes for them', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      ok(await j.settings(ana, ana.crawlId, { name: 'Friday' }));
      const crawlBefore = await j.crawlFeed(ana.crawlId);
      const borutBefore = await j.personFeed(borut);
      const othersBefore = [await j.personFeed(ana), await j.personFeed(cene)];
      const startedAt = (await ds.query('SELECT started_at FROM crawls'))[0].started_at as Date;
      clock.advance(60);

      const res = await j.remove(ana, ana.crawlId, borut.personId);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({});
      expect(await j.members(ana.crawlId)).toEqual([
        { person_id: ana.personId, is_admin: true },
        { person_id: cene.personId, is_admin: false },
      ]);
      expect(await past(ana.crawlId)).toEqual([
        {
          person_id: borut.personId,
          how: 'removed',
          at: clock.now(),
          feed_seq_at: String(crawlBefore.length + 1),
        },
      ]);
      const crawlAfter = await j.crawlFeed(ana.crawlId);
      expect(crawlAfter.slice(0, crawlBefore.length)).toEqual(crawlBefore);
      expect(crawlAfter.slice(crawlBefore.length)).toMatchObject([
        { kind: 'member', record_id: borut.personId, record: null },
      ]);
      const borutAfter = await j.personFeed(borut);
      expect(borutAfter.slice(0, borutBefore.length)).toEqual(borutBefore);
      expect(borutAfter.slice(borutBefore.length)).toMatchObject([
        { kind: 'crawl', record_id: ana.crawlId, record: null },
        {
          kind: 'removal',
          record_id: ana.crawlId,
          record: {
            crawlId: ana.crawlId,
            crawlName: 'Friday',
            crawlStartedAt: iso(startedAt),
            removedAt: iso(clock.now()),
          },
        },
      ]);
      expect(Object.keys(borutAfter.at(-1)!.record!).sort()).toEqual([
        'crawlId',
        'crawlName',
        'crawlStartedAt',
        'removedAt',
      ]);
      expect([await j.personFeed(ana), await j.personFeed(cene)]).toEqual(othersBefore);
      expectGapless(crawlAfter);
      expectGapless(borutAfter);
    });

    it('is told to the removed one’s device as the crawl gone and then the removal', async () => {
      const { ana, borut } = await crawlOfThree();
      const before = (await j.pull(borut, ana.crawlId)).person.position;
      await j.removed(ana, ana.crawlId, borut);

      const { person, crawl } = await j.pull(borut, ana.crawlId, 0, before);

      expect(crawl).toEqual({ crawlId: ana.crawlId, status: 'unavailable' });
      expect(person.changes).toMatchObject([
        { kind: 'crawl', id: ana.crawlId, gone: true },
        { kind: 'removal', id: ana.crawlId, record: { crawlId: ana.crawlId, crawlName: null } },
      ]);
    });

    it('is told to the members as the member gone, and they go on reading', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      const before = await feedSeq(ana.crawlId);
      await j.removed(ana, ana.crawlId, borut);

      for (const member of [ana, cene]) {
        const { crawl } = await j.pull(member, ana.crawlId, before);
        expect(crawl).toMatchObject({
          status: 'ok',
          position: before + 1,
          changes: [{ kind: 'member', id: borut.personId, gone: true }],
        });
      }
    });

    it('sent twice changes nothing the second time', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      await j.removed(ana, ana.crawlId, borut);
      const before = await everything(ana.crawlId, ana, borut, cene);
      clock.advance(60);

      const res = await j.remove(ana, ana.crawlId, borut.personId);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({});
      expect(await everything(ana.crawlId, ana, borut, cene)).toEqual(before);
    });

    it('IDs typed in capitals are the same crawl and person, and the records have them as the rows do', async () => {
      const { ana, borut } = await crawlOfThree();

      const res = await j.remove(ana, ana.crawlId.toUpperCase(), borut.personId.toUpperCase());

      expect(res.status).toBe(200);
      const told = (await j.personFeed(borut)).slice(-2);
      expect(told).toMatchObject([
        { kind: 'crawl', record_id: ana.crawlId, record: null },
        { kind: 'removal', record_id: ana.crawlId, record: { crawlId: ana.crawlId } },
      ]);
      expect((await j.crawlFeed(ana.crawlId)).at(-1)).toMatchObject({
        kind: 'member',
        record_id: borut.personId,
        record: null,
      });
      expect(await past(ana.crawlId)).toMatchObject([{ person_id: borut.personId }]);
    });

    it('replaces a row of an earlier leaving that an older API left beside the member’s', async () => {
      const { ana, borut } = await crawlOfThree();
      await ds.query(
        `INSERT INTO crawl_past_members (crawl_id, person_id, how, at, feed_seq_at)
         VALUES ($1, $2, 'left', $3, 2)`,
        [ana.crawlId, borut.personId, clock.now()],
      );

      await j.removed(ana, ana.crawlId, borut);

      expect(await past(ana.crawlId)).toMatchObject([
        { person_id: borut.personId, how: 'removed' },
      ]);
      expect((await j.pull(borut, ana.crawlId)).crawl.status).toBe('unavailable');
    });
  });

  describe('who may remove whom', () => {
    it('only an admin removes, never an admin, and never themselves', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      const dora = await j.person('Dora');
      await j.letIn(ana, dora);
      ok(await j.makeAdmin(ana, ana.crawlId, cene.personId));
      const stranger = await j.person('Stranger');
      const before = await everything(ana.crawlId, ana, borut, cene, dora, stranger);

      // A plain member removes nobody.
      expect(code(await j.remove(borut, ana.crawlId, dora.personId))).toEqual([403, 'not_admin']);
      expect(code(await j.remove(borut, ana.crawlId, borut.personId))).toEqual([403, 'not_admin']);
      expect(code(await j.remove(borut, ana.crawlId, stranger.personId))).toEqual([
        403,
        'not_admin',
      ]);
      expect(code(await j.remove(borut, ana.crawlId, 'no-id'))).toEqual([403, 'not_admin']);
      // Nobody removes an admin: not a plain member, not another admin, not the admin themselves.
      expect(code(await j.remove(borut, ana.crawlId, ana.personId))).toEqual([
        403,
        'target_is_admin',
      ]);
      expect(code(await j.remove(cene, ana.crawlId, ana.personId))).toEqual([
        403,
        'target_is_admin',
      ]);
      expect(code(await j.remove(ana, ana.crawlId, cene.personId))).toEqual([
        403,
        'target_is_admin',
      ]);
      const refused = await j.remove(ana, ana.crawlId, ana.personId);
      expect(apiErrorSchema.parse(refused.body)).toEqual({
        statusCode: 403,
        code: 'target_is_admin',
        message: 'An admin cannot be removed',
      });
      // Someone outside is told the crawl does not exist, whoever they name.
      for (const target of [borut.personId, ana.personId, stranger.personId, 'no-id']) {
        const res = await j.remove(stranger, ana.crawlId, target);
        expect(res.status).toBe(404);
        expect(res.body).toEqual(NOT_FOUND);
      }
      // An admin who names someone who is not in the crawl has nothing to do.
      for (const target of [stranger.personId, uuidV7(), 'no-id']) {
        const res = await j.remove(ana, ana.crawlId, target);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({});
      }
      expect(await everything(ana.crawlId, ana, borut, cene, dora, stranger)).toEqual(before);

      // The second admin removes as the first does.
      expect((await j.remove(cene, ana.crawlId, dora.personId)).status).toBe(200);
      expect((await j.members(ana.crawlId)).map((m) => m.person_id)).toEqual([
        ana.personId,
        borut.personId,
        cene.personId,
      ]);
    });

    it('a crawl or a person ID that is no ID is answered like one that is not there', async () => {
      const { ana, borut } = await crawlOfThree();
      for (const crawlId of [uuidV7(), 'no-id']) {
        const res = await j.remove(ana, crawlId, borut.personId);
        expect(res.status).toBe(404);
        expect(res.body).toEqual(NOT_FOUND);
      }
    });

    it('needs a token', async () => {
      const { ana, borut } = await crawlOfThree();
      const http = request(app.getHttpServer());
      for (const path of [
        `members/${borut.personId}/remove`,
        `members/${borut.personId}/make-admin`,
        'step-down',
      ]) {
        const res = await http.post(`/crawls/${ana.crawlId}/${path}`);
        expect(code(res)).toEqual([401, 'token_missing']);
      }
    });

    it('nobody is removed from a crawl that has ended, and someone outside cannot tell it has', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      const stranger = await j.person('Stranger');
      ok(await j.end(ana, ana.crawlId));
      const before = await everything(ana.crawlId, ana, borut, cene);

      expect(code(await j.remove(ana, ana.crawlId, borut.personId))).toEqual([409, 'crawl_ended']);
      expect(code(await j.remove(borut, ana.crawlId, cene.personId))).toEqual([409, 'crawl_ended']);
      expect(code(await j.remove(ana, ana.crawlId, uuidV7()))).toEqual([409, 'crawl_ended']);
      // The end comes before what is wrong with the target.
      expect(code(await j.remove(borut, ana.crawlId, ana.personId))).toEqual([409, 'crawl_ended']);
      expect(code(await j.remove(ana, ana.crawlId, ana.personId))).toEqual([409, 'crawl_ended']);
      const res = await j.remove(stranger, ana.crawlId, borut.personId);
      expect(res.status).toBe(404);
      expect(res.body).toEqual(NOT_FOUND);
      expect(await everything(ana.crawlId, ana, borut, cene)).toEqual(before);
    });

    it('someone who left cannot remove, and cannot be removed', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      ok(await j.leave(borut, ana.crawlId));
      const before = await everything(ana.crawlId, ana, borut, cene);

      const res = await j.remove(borut, ana.crawlId, cene.personId);
      expect(res.status).toBe(404);
      expect(res.body).toEqual(NOT_FOUND);
      expect((await j.remove(ana, ana.crawlId, borut.personId)).status).toBe(200);

      // They stay someone who left: the crawl as it was is still theirs to read.
      expect(await everything(ana.crawlId, ana, borut, cene)).toEqual(before);
      expect((await j.pull(borut, ana.crawlId)).crawl.status).toBe('ok');
    });
  });

  describe('what the removed one gets from then on', () => {
    it('nothing while the crawl goes on: not a name, not a member, not a number', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      const position = (await j.pull(borut, ana.crawlId)).crawl;
      expect(position.status).toBe('ok');
      await j.removed(ana, ana.crawlId, borut);
      const since = (await j.personFeed(borut)).length;

      ok(await j.settings(ana, ana.crawlId, { name: 'Secret new name', letsIn: 'members' }));
      const dora = await j.person('Dora Unseen');
      await j.letIn(ana, dora);
      ok(await j.makeAdmin(ana, ana.crawlId, cene.personId));
      ok(await j.leave(dora, ana.crawlId));
      await j.accepted(await j.push(cene, [{ type: 'set-name', name: 'Cene Renamed' }]));

      expect(await j.personFeed(borut)).toHaveLength(since);
      await expectNothingMore(borut, ana.crawlId, since, [
        { device: dora, name: 'Dora Unseen' },
        { device: uuidOnly(), name: 'Secret new name' },
        { device: uuidOnly(), name: 'Cene Renamed' },
      ]);
    });

    it('nothing when the crawl ends, where someone who left is told and reads all of it', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      await j.removed(ana, ana.crawlId, borut);
      ok(await j.leave(cene, ana.crawlId));
      const borutBefore = await j.personFeed(borut);
      const ceneBefore = (await j.personFeed(cene)).length;
      ok(await j.settings(ana, ana.crawlId, { name: 'The last name' }));

      ok(await j.end(ana, ana.crawlId));

      expect(await j.personFeed(borut)).toEqual(borutBefore);
      await expectNothingMore(borut, ana.crawlId, borutBefore.length, [
        { device: uuidOnly(), name: 'The last name' },
      ]);
      // The difference from leaving: Cene is told the end, and reads the whole feed.
      expect((await j.personFeed(cene)).slice(ceneBefore)).toMatchObject([
        { kind: 'crawl', record: { name: 'The last name', endedAt: iso(clock.now()) } },
      ]);
      expect((await j.pull(cene, ana.crawlId)).crawl).toMatchObject({
        status: 'ok',
        position: await feedSeq(ana.crawlId),
      });
    });

    it('nothing when the last member leaves and the crawl ends with them', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      await j.removed(ana, ana.crawlId, borut);
      await j.removed(ana, ana.crawlId, cene);
      const before = [await j.personFeed(borut), await j.personFeed(cene)];

      ok(await j.leave(ana, ana.crawlId));

      expect((await ds.query('SELECT ended_at FROM crawls'))[0].ended_at).not.toBeNull();
      expect([await j.personFeed(borut), await j.personFeed(cene)]).toEqual(before);
      for (const [i, one] of [borut, cene].entries()) {
        await expectNothingMore(one, ana.crawlId, before[i]!.length);
      }
    });

    it('nothing when the last member deletes their data and the crawl ends for someone who left', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      await j.removed(ana, ana.crawlId, borut);
      ok(await j.leave(cene, ana.crawlId));
      const borutBefore = await j.personFeed(borut);

      expect((await j.deleteMe(ana)).status).toBe(204);

      // Cene left, so the crawl ends and stays for Cene; Borut is told nothing of it.
      expect((await ds.query('SELECT ended_at FROM crawls'))[0].ended_at).not.toBeNull();
      expect(await j.personFeed(borut)).toEqual(borutBefore);
      await expectNothingMore(borut, ana.crawlId, borutBefore.length);
    });

    it('the one who started the crawl, once they stepped down, is removed like anyone', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      ok(await j.makeAdmin(ana, ana.crawlId, cene.personId));
      ok(await j.stepDown(ana, ana.crawlId));
      const before = (await j.personFeed(ana)).length;

      ok(await j.remove(cene, ana.crawlId, ana.personId));

      expect((await j.personFeed(ana)).slice(before)).toMatchObject([
        { kind: 'crawl', record_id: ana.crawlId, record: null },
        { kind: 'removal', record_id: ana.crawlId },
      ]);
      ok(await j.settings(cene, ana.crawlId, { name: 'After Ana' }));
      ok(await j.end(cene, ana.crawlId));
      expect(await j.personFeed(ana)).toHaveLength(before + 2);
      await expectNothingMore(ana, ana.crawlId, before + 2, [
        { device: uuidOnly(), name: 'After Ana' },
      ]);
      expect((await j.pull(borut, ana.crawlId)).crawl.status).toBe('ok');
    });

    it('can start a crawl of their own at once', async () => {
      const { ana, borut } = await crawlOfThree();
      await j.removed(ana, ana.crawlId, borut);

      await j.accepted(await j.push(borut, [{ type: 'start-crawl', crawlId: uuidV7() }]));
    });

    it('a new name of theirs reaches nobody in the crawl', async () => {
      const { ana, borut } = await crawlOfThree();
      await j.removed(ana, ana.crawlId, borut);
      const before = await j.crawlFeed(ana.crawlId);

      await j.accepted(await j.push(borut, [{ type: 'set-name', name: 'Borut Again' }]));

      expect(await j.crawlFeed(ana.crawlId)).toEqual(before);
    });
  });

  describe('removed earlier: asking to join again', () => {
    /** Ana's crawl of three with Borut removed, and the length of his feed right after. */
    async function withBorutRemoved(letsIn: 'admins' | 'members' = 'admins') {
      const three = await crawlOfThree();
      if (letsIn === 'members') ok(await j.settings(three.ana, three.ana.crawlId, { letsIn }));
      await j.removed(three.ana, three.ana.crawlId, three.borut);
      clock.advance(60);
      return { ...three, since: (await j.personFeed(three.borut)).length };
    }

    for (const letsIn of ['admins', 'members'] as const) {
      it(`the members see "removed earlier", and the asker is told an admin answers (lets in: ${letsIn})`, async () => {
        const { ana, borut, cene, since } = await withBorutRemoved(letsIn);
        const dora = await j.person('Dora');
        const crawlBefore = (await j.crawlFeed(ana.crawlId)).length;

        const requestId = uuidV7();
        const res = await j.ask(borut, ana.code, requestId);
        const other = await j.ask(dora, ana.code);

        expect(res.status).toBe(200);
        expect(res.body.request).toMatchObject({
          id: requestId,
          status: 'waiting',
          answeredBy: 'admins',
          crawlName: null,
          startedByName: null,
          memberCount: 0,
        });
        expect(other.body.request).toMatchObject({ answeredBy: letsIn });
        expect((await j.crawlFeed(ana.crawlId)).slice(crawlBefore)).toMatchObject([
          { kind: 'join-request', record: { id: requestId, name: 'Borut', removedEarlier: true } },
          { kind: 'join-request', record: { name: 'Dora', removedEarlier: false } },
        ]);
        expect((await j.personFeed(borut)).slice(since)).toMatchObject([
          { kind: 'join-request', record: { status: 'waiting', answeredBy: 'admins' } },
        ]);
        // What an admin's device is sent, through the wire's schema.
        expect((await j.pull(ana, ana.crawlId, crawlBefore)).crawl).toMatchObject({
          status: 'ok',
          changes: [
            { kind: 'join-request', record: { name: 'Borut', removedEarlier: true } },
            { kind: 'join-request', record: { name: 'Dora', removedEarlier: false } },
          ],
        });
        // A member who is no admin is sent only what they may answer: never the request of
        // someone who was removed earlier, and the other one only where any member answers.
        const pulled = (await j.pull(cene, ana.crawlId, crawlBefore)).crawl;
        expect(pulled).toEqual({
          crawlId: ana.crawlId,
          status: 'ok',
          position: crawlBefore + 2,
          more: false,
          changes: [
            { seq: crawlBefore + 1 },
            letsIn === 'admins'
              ? { seq: crawlBefore + 2 }
              : expect.objectContaining({ kind: 'join-request', seq: crawlBefore + 2 }),
          ],
        });
        // A repeat is answered as it stands.
        expect((await j.ask(borut, ana.code, requestId)).body).toEqual(res.body);
        await expectNothingMore(borut, ana.crawlId, since, [{ device: dora, name: 'Dora' }]);
      });
    }

    it('only an admin answers it, also where any member lets people in', async () => {
      const { ana, borut, cene, since } = await withBorutRemoved('members');
      const dora = await j.person('Dora');
      const borutRequest = await j.asked(borut, ana);
      const doraRequest = await j.asked(dora, ana);
      const before = await everything(ana.crawlId, ana, borut, cene, dora);

      for (const answer of ['let-in', 'decline']) {
        expect(code(await j.answer(cene, ana.crawlId, borutRequest, answer))).toEqual([
          403,
          'not_admin',
        ]);
      }
      // The removed one answers nothing: not Dora's request, and not their own.
      for (const requestId of [doraRequest, borutRequest]) {
        const res = await j.answer(borut, ana.crawlId, requestId, 'let-in');
        expect(res.status).toBe(404);
        expect(res.body).toEqual(NOT_FOUND);
      }
      expect(await everything(ana.crawlId, ana, borut, cene, dora)).toEqual(before);
      // The same plain member answers anyone else.
      expect((await j.answer(cene, ana.crawlId, doraRequest, 'let-in')).status).toBe(200);
      // And so does someone let in a moment ago.
      expect(code(await j.answer(dora, ana.crawlId, borutRequest, 'let-in'))).toEqual([
        403,
        'not_admin',
      ]);
      await expectNothingMore(borut, ana.crawlId, since);

      expect((await j.answer(ana, ana.crawlId, borutRequest, 'let-in')).status).toBe(200);
      expect((await j.members(ana.crawlId)).map((m) => [m.person_id, m.is_admin])).toEqual(
        expect.arrayContaining([[borut.personId, false]]),
      );
    });

    it('let back in by an admin: a plain member who reads everything, and no longer "removed earlier"', async () => {
      const { ana, borut, since } = await withBorutRemoved('members');
      const requestId = await j.asked(borut, ana);
      ok(await j.settings(ana, ana.crawlId, { name: 'Now theirs again' }));
      clock.advance(60);

      ok(await j.answer(ana, ana.crawlId, requestId, 'let-in'));

      expect(await past(ana.crawlId)).toEqual([]);
      expect((await j.personFeed(borut)).slice(since)).toMatchObject([
        { kind: 'join-request', record: { status: 'waiting' } },
        { kind: 'crawl', record_id: ana.crawlId, record: { id: ana.crawlId, leftAt: null } },
        // An admin answered, whatever the crawl says; and they are a member, so this record has
        // the crawl as it is now.
        {
          kind: 'join-request',
          record: { status: 'let-in', answeredBy: 'admins', crawlName: 'Now theirs again' },
        },
      ]);
      const { crawl } = await j.pull(borut, ana.crawlId);
      expect(crawl).toMatchObject({ status: 'ok', position: await feedSeq(ana.crawlId) });
      const members = await j.members(ana.crawlId);
      expect(members.find((m) => m.person_id === borut.personId)).toEqual({
        person_id: borut.personId,
        is_admin: false,
      });

      // They leave by themselves now: someone who left, and the next request says nothing.
      ok(await j.leave(borut, ana.crawlId));
      const again = await j.asked(borut, ana);
      expect((await j.crawlFeed(ana.crawlId)).at(-1)).toMatchObject({
        kind: 'join-request',
        record: { id: again, removedEarlier: false },
      });
    });

    it('removed a second time: the crawl gone again and a second removal, with its own time', async () => {
      const { ana, borut } = await withBorutRemoved();
      const first = (await j.personFeed(borut)).at(-1)!.record!.removedAt;
      await j.letIn(ana, borut);
      clock.advance(120);

      await j.removed(ana, ana.crawlId, borut);

      const feed = await j.personFeed(borut);
      expect(feed.slice(-2)).toMatchObject([
        { kind: 'crawl', record_id: ana.crawlId, record: null },
        { kind: 'removal', record_id: ana.crawlId, record: { removedAt: iso(clock.now()) } },
      ]);
      const removals = feed.filter((c) => c.kind === 'removal');
      expect(removals.map((c) => c.record!.removedAt)).toEqual([first, iso(clock.now())]);
      expect(await past(ana.crawlId)).toEqual([
        {
          person_id: borut.personId,
          how: 'removed',
          at: clock.now(),
          feed_seq_at: String(await feedSeq(ana.crawlId)),
        },
      ]);
      await expectNothingMore(borut, ana.crawlId, feed.length);
    });

    it('"Who lets people in" changes while they wait: they are written nothing, and an admin still answers', async () => {
      const { ana, borut, since } = await withBorutRemoved();
      const dora = await j.person('Dora');
      await j.asked(borut, ana);
      await j.asked(dora, ana);
      const doraBefore = (await j.personFeed(dora)).length;
      ok(await j.settings(ana, ana.crawlId, { name: 'Renamed since' }));

      ok(await j.settings(ana, ana.crawlId, { letsIn: 'members' }));

      // Anyone else who waits is told who answers now, with the crawl as it is now.
      expect((await j.personFeed(dora)).slice(doraBefore)).toMatchObject([
        {
          kind: 'join-request',
          record: { status: 'waiting', answeredBy: 'members', crawlName: 'Renamed since' },
        },
      ]);
      // Nothing changed for Borut, so nothing is written: not that the setting moved, and not
      // the new name.
      expect((await j.personFeed(borut)).slice(since)).toMatchObject([
        { kind: 'join-request', record: { status: 'waiting', answeredBy: 'admins' } },
      ]);
      await expectNothingMore(borut, ana.crawlId, since, [
        { device: uuidOnly(), name: 'Renamed since' },
      ]);
    });

    it('a new name while they wait is written to the members again, still "removed earlier"', async () => {
      const { ana, borut } = await withBorutRemoved();
      const requestId = await j.asked(borut, ana);

      await j.accepted(await j.push(borut, [{ type: 'set-name', name: 'Bo' }]));

      expect((await j.crawlFeed(ana.crawlId)).at(-1)).toMatchObject({
        kind: 'join-request',
        record: { id: requestId, name: 'Bo', removedEarlier: true },
      });
    });

    /** What happens in the crawl after a removed person asked: a new name and a new member. */
    async function crawlMovesOn(ana: Admin): Promise<void> {
      ok(await j.settings(ana, ana.crawlId, { name: 'Renamed since' }));
      await j.letIn(ana, await j.person('Dora Unseen'));
    }
    const MOVED_ON = [
      { device: uuidOnly(), name: 'Renamed since' },
      { device: uuidOnly(), name: 'Dora Unseen' },
    ];

    it('declined: the record says of the crawl what they were told when they asked, and asking once more is removed earlier still', async () => {
      const { ana, borut, since } = await withBorutRemoved('members');
      const requestId = await j.asked(borut, ana);
      const asked = (await j.personFeed(borut)).at(-1)!.record!;
      await crawlMovesOn(ana);

      ok(await j.answer(ana, ana.crawlId, requestId, 'decline'));

      expect((await j.personFeed(borut)).at(-1)).toEqual({
        seq: String(since + 2),
        kind: 'join-request',
        record_id: requestId,
        record: { ...asked, status: 'declined' },
      });
      expect(asked).toMatchObject({ crawlName: null, memberCount: 0, answeredBy: 'admins' });
      await expectNothingMore(borut, ana.crawlId, since, MOVED_ON);

      const again = await j.asked(borut, ana);
      expect((await j.crawlFeed(ana.crawlId)).at(-1)).toMatchObject({
        kind: 'join-request',
        record: { id: again, removedEarlier: true },
      });
    });

    it('asks, cancels and asks again: removed earlier still', async () => {
      const { ana, borut } = await withBorutRemoved('members');
      const first = await j.asked(borut, ana);
      expect((await j.cancel(borut, first)).status).toBe(204);

      const res = await j.ask(borut, ana.code);

      expect(res.body.request).toMatchObject({ status: 'waiting', answeredBy: 'admins' });
      expect((await j.crawlFeed(ana.crawlId)).at(-1)).toMatchObject({
        kind: 'join-request',
        record: { removedEarlier: true },
      });
    });

    it('the crawl ends while they wait: the request ends, with the crawl as they were told when they asked', async () => {
      const { ana, borut, since } = await withBorutRemoved('members');
      const requestId = await j.asked(borut, ana);
      const asked = (await j.personFeed(borut)).at(-1)!.record!;
      await crawlMovesOn(ana);

      ok(await j.end(ana, ana.crawlId));

      expect((await j.personFeed(borut)).slice(since + 1)).toEqual([
        {
          seq: String(since + 2),
          kind: 'join-request',
          record_id: requestId,
          record: { ...asked, status: 'ended' },
        },
      ]);
      await expectNothingMore(borut, ana.crawlId, since, MOVED_ON);
    });

    it('the last member deletes their data while they wait: the request ends the same way', async () => {
      const { ana, borut, cene, since } = await withBorutRemoved('members');
      const requestId = await j.asked(borut, ana);
      const asked = (await j.personFeed(borut)).at(-1)!.record!;
      ok(await j.settings(ana, ana.crawlId, { name: 'Renamed since' }));
      await j.removed(ana, ana.crawlId, cene);

      expect((await j.deleteMe(ana)).status).toBe(204);

      expect(await ds.query('SELECT 1 FROM crawls WHERE id = $1', [ana.crawlId])).toEqual([]);
      expect((await j.personFeed(borut)).slice(since + 1)).toEqual([
        {
          seq: String(since + 2),
          kind: 'join-request',
          record_id: requestId,
          // The card they were given, but for the starter's name: she deleted her data, and no
          // record written after that names her.
          record: { ...asked, status: 'ended', startedByName: null },
        },
      ]);
      await expectNothingMore(borut, ana.crawlId, since, [
        { device: uuidOnly(), name: 'Renamed since' },
      ]);
    });

    it('they delete their data while they wait: the request and the removal go, and the crawl stays', async () => {
      const { ana, borut } = await withBorutRemoved();
      const requestId = await j.asked(borut, ana);

      expect((await j.deleteMe(borut)).status).toBe(204);

      expect(await past(ana.crawlId)).toEqual([]);
      expect(await j.requestRows(ana.crawlId)).toEqual([]);
      expect((await j.crawlFeed(ana.crawlId)).at(-1)).toMatchObject({
        kind: 'join-request',
        record_id: requestId,
        record: null,
      });
      expect((await j.members(ana.crawlId)).length).toBe(2);
    });

    it('someone who left is not "removed earlier": any member answers them where the crawl says so', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      const dora = await j.person('Dora');
      await j.letIn(ana, dora);
      ok(await j.leave(borut, ana.crawlId));
      ok(await j.leave(dora, ana.crawlId));
      const borutRequest = await j.asked(borut, ana);
      await j.asked(dora, ana);

      ok(await j.settings(ana, ana.crawlId, { letsIn: 'members' }));

      // Written again with who answers now: a leaver is told like anyone.
      for (const leaver of [borut, dora]) {
        expect((await j.personFeed(leaver)).at(-1)).toMatchObject({
          kind: 'join-request',
          record: { status: 'waiting', answeredBy: 'members' },
        });
      }
      expect((await j.answer(cene, ana.crawlId, borutRequest, 'let-in')).status).toBe(200);
      ok(await j.end(ana, ana.crawlId));
      expect(
        (await j.personFeed(dora)).filter((c) => c.kind === 'join-request').at(-1),
      ).toMatchObject({ record: { status: 'ended', answeredBy: 'members' } });
    });

    it('the crawl ends after they were declined: the request just goes', async () => {
      const { ana, borut, since } = await withBorutRemoved();
      const requestId = await j.asked(borut, ana);
      ok(await j.answer(ana, ana.crawlId, requestId, 'decline'));

      ok(await j.end(ana, ana.crawlId));

      expect((await j.personFeed(borut)).at(-1)).toMatchObject({
        kind: 'join-request',
        record_id: requestId,
        record: null,
      });
      await expectNothingMore(borut, ana.crawlId, since);
    });

    it('the code shows them nothing: the look-up answers as for a code no crawl has', async () => {
      const { ana, borut, since } = await withBorutRemoved();
      const lookUp = (code: string) =>
        as(borut, request(app.getHttpServer()).post('/invites/lookup')).send({ code });

      const res = await lookUp(ana.code);

      expect(res.status).toBe(404);
      expect(res.body).toEqual((await lookUp('ZZZZZZ')).body);
      await expectNothingMore(borut, ana.crawlId, since);
    });

    const misses = async (device: TestDevice): Promise<number> =>
      (await ds.query('SELECT invite_misses FROM devices WHERE id = $1', [device.deviceId]))[0]
        .invite_misses;

    it('the card of their request says what the removal said, not the crawl as it is', async () => {
      const three = await crawlOfThree();
      ok(await j.settings(three.ana, three.ana.crawlId, { name: 'As it was' }));
      await j.removed(three.ana, three.ana.crawlId, three.borut);
      const { ana, borut } = three;
      const since = (await j.personFeed(borut)).length;
      await crawlMovesOn(ana);
      await j.accepted(await j.push(ana, [{ type: 'set-name', name: 'Zala Renamed' }]));

      const res = await j.ask(borut, ana.code);

      expect(res.status).toBe(200);
      expect(res.body.request).toEqual({
        id: expect.any(String),
        crawlId: ana.crawlId,
        code: ana.code,
        crawlName: 'As it was',
        crawlStartedAt: (await j.personFeed(borut)).at(since - 1)!.record!.crawlStartedAt,
        startedByName: null,
        memberCount: 0,
        answeredBy: 'admins',
        status: 'waiting',
        askedAt: iso(clock.now()),
      });
      await expectNothingMore(borut, ana.crawlId, since, [
        ...MOVED_ON,
        { device: uuidOnly(), name: 'Zala Renamed' },
      ]);
      // Someone else who asks with the same code gets the crawl as it is.
      const dora = await j.ask(await j.person('Dora'), ana.code);
      expect(dora.body.request).toMatchObject({
        crawlName: 'Renamed since',
        startedByName: 'Zala Renamed',
        memberCount: 3,
      });
    });

    it('every try of theirs is counted, one that leaves or finds a request too', async () => {
      const { ana, borut } = await withBorutRemoved();
      expect((await j.ask(borut, 'ZZZZZZ')).status).toBe(404);
      for (const tries of [3, 5, 7]) {
        const requestId = await j.asked(borut, ana);
        // A repeat finds the request that waits, and is a try as well.
        expect((await j.ask(borut, ana.code)).body.request.id).toBe(requestId);
        expect(await misses(borut)).toBe(tries);
        expect((await j.cancel(borut, requestId)).status).toBe(204);
      }
    });

    it('asking and cancelling stops at the limit, as wrong codes do, and the next window lets them ask', async () => {
      const { ana, borut } = await withBorutRemoved();
      for (let i = 0; i < 10; i++) {
        expect((await j.cancel(borut, await j.asked(borut, ana))).status).toBe(204);
      }
      expect(await misses(borut)).toBe(10);

      expect(code(await j.ask(borut, ana.code))).toEqual([429, 'too_many_tries']);
      expect(await j.requestRows(ana.crawlId)).toEqual([]);

      await ds.query(
        `UPDATE devices SET invite_miss_window_at = invite_miss_window_at - make_interval(secs => $2)
         WHERE id = $1`,
        [borut.deviceId, INVITE_MISS_WINDOW_SECONDS + 1],
      );
      expect((await j.ask(borut, ana.code)).status).toBe(200);
      expect(await misses(borut)).toBe(1);
      // Someone who was not removed asks and cancels for nothing.
      const dora = await j.person('Dora');
      expect((await j.cancel(dora, await j.asked(dora, ana))).status).toBe(204);
      expect(await misses(dora)).toBe(0);
    });

    it('removed a second time: the card says what the newest removal said', async () => {
      const { ana, borut } = await crawlOfThree();
      ok(await j.settings(ana, ana.crawlId, { name: 'First' }));
      await j.removed(ana, ana.crawlId, borut);
      await j.letIn(ana, borut);
      ok(await j.settings(ana, ana.crawlId, { name: 'Second' }));
      await j.removed(ana, ana.crawlId, borut);
      const since = (await j.personFeed(borut)).length;
      ok(await j.settings(ana, ana.crawlId, { name: 'Third' }));

      const res = await j.ask(borut, ana.code);

      expect(res.body.request).toMatchObject({ crawlName: 'Second', memberCount: 0 });
      await expectNothingMore(borut, ana.crawlId, since, [{ device: uuidOnly(), name: 'Third' }]);
    });

    it('a removal the feed has no record of: the card names nothing', async () => {
      const { ana, borut } = await withBorutRemoved();
      ok(await j.settings(ana, ana.crawlId, { name: 'Named since' }));
      await ds.query(`DELETE FROM person_changes WHERE person_id = $1 AND kind = 'removal'`, [
        borut.personId,
      ]);

      const res = await j.ask(borut, ana.code);

      expect(res.body.request).toMatchObject({
        crawlName: null,
        startedByName: null,
        memberCount: 0,
        answeredBy: 'admins',
      });
    });

    describe('an ask that leaves no request is a wrong code to them', () => {
      /** Asks with the crawl's code and with a code no crawl has: the two answers must be one. */
      async function expectAsWrongCode(borut: SignedIn, ana: Admin, requestId = uuidV7()) {
        const before = await misses(borut);
        const allRequests = () =>
          ds.query('SELECT id, crawl_id, person_id, status FROM join_requests ORDER BY id');
        const crawl = await everything(ana.crawlId, ana, borut);
        const requests = await allRequests();
        const res = await j.ask(borut, ana.code, requestId);
        const wrong = await j.ask(borut, 'ZZZZZZ', requestId);
        expect(res.status).toBe(404);
        expect(res.body).toEqual(wrong.body);
        expect(res.body.code).toBe('invite_not_found');
        expect(await misses(borut)).toBe(before + 2);
        // Nothing was written: not to the crawl, not to their own feed, not to any request.
        expect(await everything(ana.crawlId, ana, borut)).toEqual(crawl);
        expect(await allRequests()).toEqual(requests);
      }

      it('in another crawl by now', async () => {
        const { ana, borut, since } = await withBorutRemoved();
        await j.accepted(await j.push(borut, [{ type: 'start-crawl', crawlId: uuidV7() }]));
        const own = (await j.personFeed(borut)).length;

        await expectAsWrongCode(borut, ana);

        expect((await j.personFeed(borut)).length).toBe(own);
        expect((await j.personFeed(borut)).slice(since).map((c) => c.kind)).toEqual(['crawl']);
        // Someone who was not removed is told why.
        const dora = await j.person('Dora');
        await j.accepted(await j.push(dora, [{ type: 'start-crawl', crawlId: uuidV7() }]));
        expect(code(await j.ask(dora, ana.code))).toEqual([409, 'already_in_crawl']);
        expect(await misses(dora)).toBe(0);
      });

      it('waiting to be let into another crawl', async () => {
        const { ana, borut } = await withBorutRemoved();
        const eva = await j.adminWithCrawl('Eva');
        await j.asked(borut, eva);

        await expectAsWrongCode(borut, ana);
      });

      it('too many people wait already', async () => {
        const { ana, borut } = await withBorutRemoved();
        for (let i = 0; i < JOIN_REQUESTS_WAITING_MAX; i++) {
          await j.asked(await j.person(`Waiting ${i}`), ana);
        }

        await expectAsWrongCode(borut, ana);
      });

      it('with the ID of their own request that waits in another crawl', async () => {
        const { ana, borut } = await withBorutRemoved();
        const eva = await j.adminWithCrawl('Eva');
        const elsewhere = await j.asked(borut, eva);

        await expectAsWrongCode(borut, ana, elsewhere);

        // Someone who was not removed gets that request as it stands.
        const dora = await j.person('Dora');
        const doraElsewhere = await j.asked(dora, eva);
        expect((await j.ask(dora, ana.code, doraElsewhere)).status).toBe(200);
      });

      it('with the ID of their own request that was declined, here or in another crawl', async () => {
        const { ana, borut } = await withBorutRemoved();
        const declined = await j.asked(borut, ana);
        ok(await j.answer(ana, ana.crawlId, declined, 'decline'));

        await expectAsWrongCode(borut, ana, declined);

        // With an ID of its own the ask is taken, and cancelled again.
        expect((await j.cancel(borut, await j.asked(borut, ana))).status).toBe(204);
        const eva = await j.adminWithCrawl('Eva');
        const there = await j.asked(borut, eva);
        ok(await j.answer(eva, eva.crawlId, there, 'decline'));
        await expectAsWrongCode(borut, ana, there);
      });

      it('declined, and too many people wait by now: the declined request stays', async () => {
        const { ana, borut } = await withBorutRemoved();
        const declined = await j.asked(borut, ana);
        ok(await j.answer(ana, ana.crawlId, declined, 'decline'));
        for (let i = 0; i < JOIN_REQUESTS_WAITING_MAX; i++) {
          await j.asked(await j.person(`Waiting ${i}`), ana);
        }

        await expectAsWrongCode(borut, ana);

        expect(await j.requestRows(ana.crawlId)).toContainEqual({
          id: declined,
          status: 'declined',
        });
      });

      it('with the ID of another person’s request', async () => {
        const { ana, borut } = await withBorutRemoved();
        const doraRequest = await j.asked(await j.person('Dora'), ana);

        await expectAsWrongCode(borut, ana, doraRequest);
      });

      it('after ten of them the device waits, as after ten wrong codes', async () => {
        const { ana, borut } = await withBorutRemoved();
        await j.accepted(await j.push(borut, [{ type: 'start-crawl', crawlId: uuidV7() }]));
        for (let i = 0; i < 10; i++) expect((await j.ask(borut, ana.code)).status).toBe(404);

        expect(code(await j.ask(borut, ana.code))).toEqual([429, 'too_many_tries']);
        expect(code(await j.ask(borut, 'ZZZZZZ'))).toEqual([429, 'too_many_tries']);
      });
    });

    it('someone removed from one crawl is not "removed earlier" in another', async () => {
      const { ana, borut } = await withBorutRemoved();
      const eva = await j.adminWithCrawl('Eva');
      ok(await j.settings(eva, eva.crawlId, { letsIn: 'members' }));

      const res = await j.ask(borut, eva.code);

      expect(res.body.request).toMatchObject({ answeredBy: 'members' });
      expect((await j.crawlFeed(eva.crawlId)).at(-1)).toMatchObject({
        kind: 'join-request',
        record: { removedEarlier: false },
      });
      expect(await past(ana.crawlId)).toHaveLength(1);
    });
  });

  /** A stand-in for a text that has no person: only the name is looked for. */
  function uuidOnly(): TestDevice {
    return { deviceId: uuidV7(), personId: uuidV7(), publicKey: '', sign: () => '' };
  }
});
