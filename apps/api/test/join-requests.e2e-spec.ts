import {
  INVITE_MISSES_MAX,
  JOIN_REQUESTS_WAITING_MAX,
  type MyJoinRequestRecord,
  type PullResponse,
  answerJoinResponseSchema,
  askToJoinResponseSchema,
  pullResponseSchema,
} from '@izi-crawler/shared';
import type { INestApplication } from '@nestjs/common';
import request, { type Response } from 'supertest';
import type { DataSource } from 'typeorm';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import { type TestDevice, registeredDevice, uuidV7 } from './support/device.js';
import { joining } from './support/joining.js';

type SignedIn = TestDevice & { token: string };
type Admin = SignedIn & { crawlId: string; code: string; startedAt: string };
type Change = { kind: string; record_id: string; record: Record<string, unknown> | null };

describe('join requests', () => {
  let app: INestApplication;
  let ds: DataSource;
  let clock: FakeClock;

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
  const as = (device: SignedIn, req: request.Test) =>
    req.set('Authorization', `Bearer ${device.token}`);
  const http = () => request(app.getHttpServer());

  const push = (device: SignedIn, actions: Record<string, unknown>[]) =>
    as(device, http().post('/sync/push')).send({
      sentAt: iso(clock.now()),
      actions: actions.map((action) => ({
        id: uuidV7(),
        happenedAt: iso(clock.now()),
        ...action,
      })),
    });

  const ask = (device: SignedIn, code: string, requestId: string = uuidV7()) =>
    as(device, http().post('/join-requests')).send({ requestId, code });
  const cancel = (device: SignedIn, requestId: string) =>
    as(device, http().delete(`/join-requests/${requestId}`));
  const answer = (device: SignedIn, crawlId: string, requestId: string, what: string) =>
    as(device, http().post(`/crawls/${crawlId}/join-requests/${requestId}/answer`)).send({
      answer: what,
    });
  const lookUp = (device: SignedIn, code: string) =>
    as(device, http().post('/invites/lookup')).send({ code });
  const settings = (device: SignedIn, crawlId: string, body: object) =>
    as(device, http().post(`/crawls/${crawlId}/settings`)).send(body);
  const end = (device: SignedIn, crawlId: string) =>
    as(device, http().post(`/crawls/${crawlId}/end`));

  async function pull(device: SignedIn, crawlIds: string[] = []): Promise<PullResponse> {
    const res = await as(device, http().post('/sync/pull')).send({
      person: { after: 0 },
      crawls: crawlIds.map((crawlId) => ({ crawlId, after: 0 })),
    });
    expect(res.status).toBe(200);
    return pullResponseSchema.parse(res.body);
  }

  async function accepted(res: Response): Promise<void> {
    expect(res.status).toBe(200);
    for (const one of res.body.results) expect(one.status).toBe('accepted');
  }

  /** A registered person; with a name when one is given. */
  async function person(name?: string): Promise<SignedIn> {
    const device = await registeredDevice(app);
    if (name) await accepted(await push(device, [{ type: 'set-name', name }]));
    return device;
  }

  /** A named person who started a crawl, with the crawl's invite code. */
  async function adminWithCrawl(name = 'Ana'): Promise<Admin> {
    const device = await person(name);
    const crawlId = uuidV7();
    const startedAt = iso(clock.now());
    await accepted(await push(device, [{ type: 'start-crawl', crawlId }]));
    const [row]: { invite_code: string }[] = await ds.query(
      'SELECT invite_code FROM crawls WHERE id = $1',
      [crawlId],
    );
    return { ...device, crawlId, code: row!.invite_code, startedAt };
  }

  /** Asks, and answers with the request's ID. */
  async function asked(device: SignedIn, admin: Admin): Promise<string> {
    const requestId = uuidV7();
    const res = await ask(device, admin.code, requestId);
    expect(res.status).toBe(200);
    return requestId;
  }

  async function letIn(admin: Admin, device: SignedIn): Promise<void> {
    const requestId = await asked(device, admin);
    expect((await answer(admin, admin.crawlId, requestId, 'let-in')).status).toBe(200);
  }

  const crawlFeed = (crawlId: string): Promise<Change[]> =>
    ds.query('SELECT kind, record_id, record FROM crawl_changes WHERE crawl_id = $1 ORDER BY seq', [
      crawlId,
    ]);
  const personFeed = (device: TestDevice): Promise<Change[]> =>
    ds.query(
      'SELECT kind, record_id, record FROM person_changes WHERE person_id = $1 ORDER BY seq',
      [device.personId],
    );
  const requestRows = (
    crawlId: string,
  ): Promise<{ id: string; person_id: string; status: string; answered_at: Date | null }[]> =>
    ds.query(
      'SELECT id, person_id, status, answered_at FROM join_requests WHERE crawl_id = $1 ORDER BY asked_at, id',
      [crawlId],
    );
  const memberIds = async (crawlId: string): Promise<string[]> =>
    (
      await ds.query<{ person_id: string }[]>(
        'SELECT person_id FROM crawl_members WHERE crawl_id = $1 ORDER BY joined_at, person_id',
        [crawlId],
      )
    ).map((row) => row.person_id);

  /** The record a waiting person's feed holds of this crawl, as the design allows it. */
  const card = (admin: Admin, requestId: string, over: Partial<MyJoinRequestRecord> = {}) => ({
    id: requestId,
    crawlId: admin.crawlId,
    code: admin.code,
    crawlName: null,
    crawlStartedAt: admin.startedAt,
    startedByName: 'Ana',
    memberCount: 1,
    answeredBy: 'admins',
    status: 'waiting',
    askedAt: iso(clock.now()),
    ...over,
  });

  const ALLOWED_KEYS = [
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
   * The privacy rule: someone who is not a member has nothing of the crawl but the records of
   * their own request. Their feed has no other kind of change about it, the crawl's feed is
   * `unavailable`, every call on the crawl is the 404 of a crawl that does not exist, a check-in
   * is refused as for a crawl that does not exist, and no
   * member's ID is anywhere in what they are sent.
   */
  async function expectNothingOfTheCrawl(
    outsider: SignedIn,
    admin: Admin,
    members: TestDevice[] = [],
  ): Promise<void> {
    const res = await as(outsider, http().post('/sync/pull')).send({
      person: { after: 0 },
      crawls: [{ crawlId: admin.crawlId, after: 0 }],
    });
    expect(res.status).toBe(200);
    const body = res.body as PullResponse;
    expect(body.crawls).toEqual([{ crawlId: admin.crawlId, status: 'unavailable' }]);
    for (const change of body.person.changes) {
      expect(['profile', 'join-request']).toContain(change.kind);
      if (change.kind === 'join-request' && 'record' in change) {
        expect(Object.keys(change.record).sort()).toEqual(ALLOWED_KEYS);
      }
    }
    const text = JSON.stringify(res.body);
    for (const member of [admin, ...members]) expect(text).not.toContain(member.personId);

    const unknown = uuidV7();
    const notFound = { statusCode: 404, code: 'crawl_not_found', message: 'No such crawl' };
    for (const crawlId of [admin.crawlId, unknown]) {
      for (const res of [
        await end(outsider, crawlId),
        await settings(outsider, crawlId, { letsIn: 'members' }),
        await answer(outsider, crawlId, uuidV7(), 'let-in'),
        await as(outsider, http().post(`/crawls/${crawlId}/leave`)),
        await as(outsider, http().post(`/crawls/${crawlId}/members/${admin.personId}/remove`)),
        await as(outsider, http().post(`/crawls/${crawlId}/members/${outsider.personId}/remove`)),
        await as(
          outsider,
          http().post(`/crawls/${crawlId}/members/${outsider.personId}/make-admin`),
        ),
        await as(outsider, http().post(`/crawls/${crawlId}/step-down`)),
      ]) {
        expect(res.status).toBe(404);
        expect(res.body).toEqual(notFound);
      }
    }
    // Nor can they check in to it: the answer is the one for a crawl that does not exist.
    await joining(() => ({ app, ds, clock })).expectCheckInRefused(outsider, admin.crawlId);
  }

  describe('asking', () => {
    it('makes a waiting request: the row, one record in the crawl’s feed, one in the asker’s', async () => {
      const admin = await adminWithCrawl();
      const borut = await person('Borut');
      const crawlBefore = await crawlFeed(admin.crawlId);
      const adminBefore = await personFeed(admin);
      const borutBefore = await personFeed(borut);
      clock.advance(60);
      const requestId = uuidV7();

      const res = await ask(borut, admin.code, requestId);
      expect(res.status).toBe(200);
      const mine = card(admin, requestId);
      expect(res.body).toEqual({ request: mine });
      expect(askToJoinResponseSchema.parse(res.body)).toEqual(res.body);

      expect(await requestRows(admin.crawlId)).toEqual([
        { id: requestId, person_id: borut.personId, status: 'waiting', answered_at: null },
      ]);
      expect(await crawlFeed(admin.crawlId)).toEqual([
        ...crawlBefore,
        {
          kind: 'join-request',
          record_id: requestId,
          record: {
            id: requestId,
            crawlId: admin.crawlId,
            name: 'Borut',
            askedAt: iso(clock.now()),
            removedEarlier: false,
          },
        },
      ]);
      expect(await personFeed(borut)).toEqual([
        ...borutBefore,
        { kind: 'join-request', record_id: requestId, record: mine },
      ]);
      expect(await personFeed(admin)).toEqual(adminBefore);
      expect(await memberIds(admin.crawlId)).toEqual([admin.personId]);
    });

    it('a waiting person gets their one record and nothing of the crawl; an admin gets the request', async () => {
      const admin = await adminWithCrawl();
      const cene = await person('Cene');
      await letIn(admin, cene);
      const borut = await person('Borut');
      const requestId = await asked(borut, admin);

      await expectNothingOfTheCrawl(borut, admin, [cene]);
      const mine = (await pull(borut)).person.changes.filter((c) => c.kind === 'join-request');
      expect(mine).toMatchObject([
        { id: requestId, record: { status: 'waiting', memberCount: 2 } },
      ]);

      // Only a member who may answer is sent the request in the crawl's feed.
      for (const member of [admin, cene]) {
        const [crawl] = (await pull(member, [admin.crawlId])).crawls;
        expect(crawl).toMatchObject({ status: 'ok' });
        const changes = crawl!.status === 'ok' ? crawl!.changes : [];
        expect(
          changes.filter((c) => 'kind' in c && c.kind === 'join-request' && c.id === requestId),
        ).toMatchObject(
          member === admin
            ? [{ id: requestId, record: { name: 'Borut', removedEarlier: false } }]
            : [],
        );
      }
    });

    it('the record says who answers when the crawl lets any member in', async () => {
      const admin = await adminWithCrawl();
      expect(
        (await settings(admin, admin.crawlId, { letsIn: 'members', name: 'Stag' })).status,
      ).toBe(200);
      const borut = await person('Borut');
      const res = await ask(borut, admin.code);
      expect(res.body.request).toMatchObject({ answeredBy: 'members', crawlName: 'Stag' });
    });

    it('needs a token, a body of its shape, and a code that a crawl that is on has', async () => {
      const admin = await adminWithCrawl();
      const borut = await person('Borut');
      const body = { requestId: uuidV7(), code: admin.code };

      const noToken = await http().post('/join-requests').send(body);
      expect(noToken.status).toBe(401);
      expect(noToken.body).toMatchObject({ code: 'token_missing' });

      for (const bad of [
        {},
        { code: admin.code },
        { requestId: body.requestId },
        { ...body, code: admin.code.toLowerCase() },
        { ...body, requestId: 'nope' },
        { ...body, crawlId: admin.crawlId },
      ]) {
        const res = await as(borut, http().post('/join-requests')).send(bad);
        expect(res.status, JSON.stringify(bad)).toBe(400);
        expect(res.body).toMatchObject({ code: 'invalid_request' });
      }
      expect(await requestRows(admin.crawlId)).toEqual([]);
    });

    it('a wrong code is 404 and a miss, in the one count the look-up has too', async () => {
      const admin = await adminWithCrawl();
      const borut = await person('Borut');
      const wrong = admin.code === '222222' ? '333333' : '222222';
      const misses = async () =>
        (
          await ds.query<{ invite_misses: number }[]>(
            'SELECT invite_misses FROM devices WHERE id = $1',
            [borut.deviceId],
          )
        )[0]!.invite_misses;

      const miss = await ask(borut, wrong);
      expect(miss.status).toBe(404);
      expect(miss.body).toMatchObject({ statusCode: 404, code: 'invite_not_found' });
      expect(await misses()).toBe(1);

      for (let i = 1; i < INVITE_MISSES_MAX; i++) {
        const res = i % 2 ? await lookUp(borut, wrong) : await ask(borut, wrong);
        expect(res.status).toBe(404);
      }
      expect(await misses()).toBe(INVITE_MISSES_MAX);
      // At the limit a right code is refused too, by asking and by the look-up.
      for (const res of [await ask(borut, admin.code), await lookUp(borut, admin.code)]) {
        expect(res.status).toBe(429);
        expect(res.body).toMatchObject({ statusCode: 429, code: 'too_many_tries' });
      }
      expect(await requestRows(admin.crawlId)).toEqual([]);

      // A right code is no miss.
      const cene = await person('Cene');
      expect((await ask(cene, admin.code)).status).toBe(200);
      const [row]: { invite_misses: number }[] = await ds.query(
        'SELECT invite_misses FROM devices WHERE id = $1',
        [cene.deviceId],
      );
      expect(row!.invite_misses).toBe(0);
    });

    it('the code of an ended crawl is not found, like a wrong one', async () => {
      const admin = await adminWithCrawl();
      const borut = await person('Borut');
      expect((await end(admin, admin.crawlId)).status).toBe(200);
      const res = await ask(borut, admin.code);
      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ code: 'invite_not_found' });
    });

    it('a person with no name is 409 name_required', async () => {
      const admin = await adminWithCrawl();
      const nameless = await person();
      const res = await ask(nameless, admin.code);
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ statusCode: 409, code: 'name_required' });
      expect(await requestRows(admin.crawlId)).toEqual([]);
    });

    it('a member of a crawl that is on is 409 already_in_crawl: their own, or this one', async () => {
      const admin = await adminWithCrawl();
      const other = await adminWithCrawl('Borut');
      const cene = await person('Cene');
      await letIn(admin, cene);
      for (const device of [other, cene, admin]) {
        const res = await ask(device, admin.code);
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ statusCode: 409, code: 'already_in_crawl' });
      }
      expect(await requestRows(admin.crawlId)).toEqual([]);

      // A crawl that has ended does not count.
      expect((await end(other, other.crawlId)).status).toBe(200);
      expect((await ask(other, admin.code)).status).toBe(200);
    });

    it('a request ID another person used is 400, and tells nothing of that request', async () => {
      const admin = await adminWithCrawl();
      const borut = await person('Borut');
      const cene = await person('Cene');
      const requestId = await asked(borut, admin);
      const res = await ask(cene, admin.code, requestId);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ statusCode: 400, code: 'invalid_request' });
      expect(JSON.stringify(res.body)).not.toContain(borut.personId);
      expect(await requestRows(admin.crawlId)).toHaveLength(1);
    });

    it('the same ask sent twice is one request, answered as it stands', async () => {
      const admin = await adminWithCrawl();
      const borut = await person('Borut');
      const requestId = uuidV7();
      const first = await ask(borut, admin.code, requestId);
      const borutBefore = await personFeed(borut);
      // The crawl changes meanwhile: the repeat still says what the person's feed says.
      const cene = await person('Cene');
      await letIn(admin, cene);
      expect((await settings(admin, admin.crawlId, { name: 'Stag' })).status).toBe(200);
      clock.advance(30);

      const again = await ask(borut, admin.code, requestId);
      expect(again.status).toBe(200);
      expect(again.body).toEqual(first.body);
      // A second ask with a new ID while the first waits: the first, as it stands.
      const other = await ask(borut, admin.code, uuidV7());
      expect(other.status).toBe(200);
      expect(other.body).toEqual(first.body);

      expect(await requestRows(admin.crawlId)).toHaveLength(1);
      expect(await personFeed(borut)).toEqual(borutBefore);
      expect(
        (await crawlFeed(admin.crawlId)).filter((c) => c.record_id === requestId),
      ).toHaveLength(1);
    });

    it('a full crawl does not stop an ask in another crawl', async () => {
      const full = await adminWithCrawl();
      const other = await adminWithCrawl('Dora');
      for (let i = 0; i < JOIN_REQUESTS_WAITING_MAX; i++) await asked(await person(`P${i}`), full);

      expect((await ask(await person('Borut'), other.code)).status).toBe(200);
    });

    it('the ID of the person’s own waiting request, sent with another crawl’s code, is that request as it stands', async () => {
      const admin = await adminWithCrawl();
      const other = await adminWithCrawl('Dora');
      const borut = await person('Borut');
      const requestId = await asked(borut, admin);

      const res = await ask(borut, other.code, requestId);
      expect(res.status).toBe(200);
      expect(res.body.request).toMatchObject({ id: requestId, crawlId: admin.crawlId });
      expect(await requestRows(other.crawlId)).toEqual([]);
    });

    it('a person waits in one crawl at a time: a second crawl is 409 request_open', async () => {
      const admin = await adminWithCrawl();
      const other = await adminWithCrawl('Cene');
      const borut = await person('Borut');
      await asked(borut, admin);
      const res = await ask(borut, other.code);
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ statusCode: 409, code: 'request_open' });
      expect(await requestRows(other.crawlId)).toEqual([]);
    });

    it(`the crawl has room for ${JOIN_REQUESTS_WAITING_MAX} waiting requests; a declined one takes none`, async () => {
      const admin = await adminWithCrawl();
      const first = await person('First');
      const firstRequest = await asked(first, admin);
      for (let i = 1; i < JOIN_REQUESTS_WAITING_MAX; i++) {
        await asked(await person(`P${i}`), admin);
      }
      const late = await person('Late');
      const full = await ask(late, admin.code);
      expect(full.status).toBe(409);
      expect(full.body).toMatchObject({ statusCode: 409, code: 'requests_full' });
      expect(await personFeed(late)).toHaveLength(2);

      expect((await answer(admin, admin.crawlId, firstRequest, 'decline')).status).toBe(200);
      expect((await ask(late, admin.code)).status).toBe(200);
      // The declined one asks again and finds the crawl full: the declined request stays.
      const again = await ask(first, admin.code);
      expect(again.status).toBe(409);
      expect(again.body).toMatchObject({ code: 'requests_full' });
      const rows = await requestRows(admin.crawlId);
      expect(rows.filter((row) => row.status === 'waiting')).toHaveLength(
        JOIN_REQUESTS_WAITING_MAX,
      );
      expect(rows.find((row) => row.id === firstRequest)).toMatchObject({ status: 'declined' });
    });

    it('asking again after a decline is a new request, and the declined one goes', async () => {
      const admin = await adminWithCrawl();
      const other = await adminWithCrawl('Cene');
      const borut = await person('Borut');
      const declined = await asked(borut, admin);
      expect((await answer(admin, admin.crawlId, declined, 'decline')).status).toBe(200);
      // The same ID again is the declined request, as it stands.
      const same = await ask(borut, admin.code, declined);
      expect(same.body.request).toMatchObject({ id: declined, status: 'declined' });
      const crawlBefore = await crawlFeed(admin.crawlId);
      const borutBefore = await personFeed(borut);

      const second = uuidV7();
      const res = await ask(borut, admin.code, second);
      expect(res.status).toBe(200);
      expect(res.body.request).toMatchObject({ id: second, status: 'waiting' });
      expect(await requestRows(admin.crawlId)).toMatchObject([{ id: second, status: 'waiting' }]);
      expect(await personFeed(borut)).toEqual([
        ...borutBefore,
        { kind: 'join-request', record_id: declined, record: null },
        { kind: 'join-request', record_id: second, record: res.body.request },
      ]);
      expect((await crawlFeed(admin.crawlId)).slice(crawlBefore.length)).toMatchObject([
        { kind: 'join-request', record_id: second, record: { name: 'Borut' } },
      ]);

      // Declined again, then asking in another crawl: the declined one goes there too.
      expect((await answer(admin, admin.crawlId, second, 'decline')).status).toBe(200);
      const adminCrawlBefore = await crawlFeed(admin.crawlId);
      const third = await asked(borut, other);
      expect(await requestRows(admin.crawlId)).toEqual([]);
      expect(await requestRows(other.crawlId)).toMatchObject([{ id: third }]);
      expect(await crawlFeed(admin.crawlId)).toEqual(adminCrawlBefore);
      expect((await personFeed(borut)).slice(-2)).toMatchObject([
        { record_id: second, record: null },
        { record_id: third, record: { status: 'waiting', crawlId: other.crawlId } },
      ]);
    });
  });

  it('the database itself refuses a second waiting request of one person', async () => {
    const admin = await adminWithCrawl();
    const other = await adminWithCrawl('Cene');
    const borut = await person('Borut');
    await asked(borut, admin);
    const second = ds.query(
      `INSERT INTO join_requests (id, crawl_id, person_id, status, asked_at)
       VALUES ($1, $2, $3, 'waiting', $4)`,
      [uuidV7(), other.crawlId, borut.personId, clock.now()],
    );
    await expect(second).rejects.toThrow(/join_requests_one_waiting/);
  });

  describe('cancelling', () => {
    it('a waiting request goes, with gone in both feeds; a second cancel changes nothing', async () => {
      const admin = await adminWithCrawl();
      const borut = await person('Borut');
      const requestId = await asked(borut, admin);
      const crawlBefore = await crawlFeed(admin.crawlId);
      const borutBefore = await personFeed(borut);
      const gone = { kind: 'join-request', record_id: requestId, record: null };

      const res = await cancel(borut, requestId);
      expect(res.status).toBe(204);
      expect(res.text).toBe('');
      expect(await requestRows(admin.crawlId)).toEqual([]);
      expect(await crawlFeed(admin.crawlId)).toEqual([...crawlBefore, gone]);
      expect(await personFeed(borut)).toEqual([...borutBefore, gone]);

      expect((await cancel(borut, requestId)).status).toBe(204);
      expect(await crawlFeed(admin.crawlId)).toEqual([...crawlBefore, gone]);
      expect(await personFeed(borut)).toEqual([...borutBefore, gone]);

      await expectNothingOfTheCrawl(borut, admin);
      // And they can ask again.
      expect((await ask(borut, admin.code)).status).toBe(200);
    });

    it('a declined request is closed: gone in the person’s feed, nothing in the crawl’s', async () => {
      const admin = await adminWithCrawl();
      const borut = await person('Borut');
      const requestId = await asked(borut, admin);
      expect((await answer(admin, admin.crawlId, requestId, 'decline')).status).toBe(200);
      const crawlBefore = await crawlFeed(admin.crawlId);
      const borutBefore = await personFeed(borut);

      expect((await cancel(borut, requestId)).status).toBe(204);
      expect(await requestRows(admin.crawlId)).toEqual([]);
      expect(await crawlFeed(admin.crawlId)).toEqual(crawlBefore);
      expect(await personFeed(borut)).toEqual([
        ...borutBefore,
        { kind: 'join-request', record_id: requestId, record: null },
      ]);
    });

    it('anything that is not the caller’s own request is 204 and changes nothing', async () => {
      const admin = await adminWithCrawl();
      const borut = await person('Borut');
      const cene = await person('Cene');
      const requestId = await asked(borut, admin);
      const crawlBefore = await crawlFeed(admin.crawlId);

      for (const [device, id] of [
        [cene, requestId],
        [admin, requestId],
        [cene, uuidV7()],
        [cene, 'not-an-id'],
      ] as const) {
        const res = await cancel(device, id);
        expect(res.status).toBe(204);
      }
      expect(await requestRows(admin.crawlId)).toMatchObject([
        { id: requestId, status: 'waiting' },
      ]);
      expect(await crawlFeed(admin.crawlId)).toEqual(crawlBefore);

      const noToken = await http().delete(`/join-requests/${requestId}`);
      expect(noToken.status).toBe(401);
    });
  });

  describe('answering', () => {
    it('let in: a plain member, the crawl in their feed before the request’s last record', async () => {
      const admin = await adminWithCrawl();
      const borut = await person('Borut');
      const requestId = await asked(borut, admin);
      const askedAt = iso(clock.now());
      const crawlBefore = await crawlFeed(admin.crawlId);
      const borutBefore = await personFeed(borut);
      const adminBefore = await personFeed(admin);
      clock.advance(120);

      const res = await answer(admin, admin.crawlId, requestId, 'let-in');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({});
      expect(answerJoinResponseSchema.parse(res.body)).toEqual({});

      expect(await requestRows(admin.crawlId)).toEqual([]);
      expect(
        await ds.query(
          'SELECT person_id, is_admin, joined_at FROM crawl_members WHERE crawl_id = $1 ORDER BY joined_at',
          [admin.crawlId],
        ),
      ).toEqual([
        { person_id: admin.personId, is_admin: true, joined_at: new Date(admin.startedAt) },
        { person_id: borut.personId, is_admin: false, joined_at: clock.now() },
      ]);
      expect(await crawlFeed(admin.crawlId)).toEqual([
        ...crawlBefore,
        {
          kind: 'member',
          record_id: borut.personId,
          record: {
            crawlId: admin.crawlId,
            personId: borut.personId,
            name: 'Borut',
            isAdmin: false,
            joinedAt: iso(clock.now()),
          },
        },
        { kind: 'join-request', record_id: requestId, record: null },
      ]);
      expect(await personFeed(borut)).toEqual([
        ...borutBefore,
        {
          kind: 'crawl',
          record_id: admin.crawlId,
          record: {
            id: admin.crawlId,
            name: null,
            startedAt: admin.startedAt,
            endedAt: null,
            leftAt: null,
          },
        },
        {
          kind: 'join-request',
          record_id: requestId,
          record: card(admin, requestId, { status: 'let-in', memberCount: 2, askedAt }),
        },
      ]);
      expect(await personFeed(admin)).toEqual(adminBefore);

      // Both now read the whole feed of the crawl, with two members.
      for (const member of [admin, borut]) {
        const [crawl] = (await pull(member, [admin.crawlId])).crawls;
        expect(crawl).toMatchObject({ status: 'ok', position: crawlBefore.length + 2 });
      }
      // And the new member is in a crawl: no start, no other request.
      const start = await push(borut, [{ type: 'start-crawl', crawlId: uuidV7() }]);
      expect(start.body.results[0]).toMatchObject({ status: 'refused', code: 'already_in_crawl' });
    });

    it('decline: the row stays as declined, and the person still has nothing of the crawl', async () => {
      const admin = await adminWithCrawl();
      const borut = await person('Borut');
      const requestId = await asked(borut, admin);
      const askedAt = iso(clock.now());
      const crawlBefore = await crawlFeed(admin.crawlId);
      const borutBefore = await personFeed(borut);
      clock.advance(120);

      const res = await answer(admin, admin.crawlId, requestId, 'decline');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({});
      expect(await requestRows(admin.crawlId)).toEqual([
        { id: requestId, person_id: borut.personId, status: 'declined', answered_at: clock.now() },
      ]);
      expect(await memberIds(admin.crawlId)).toEqual([admin.personId]);
      expect(await crawlFeed(admin.crawlId)).toEqual([
        ...crawlBefore,
        { kind: 'join-request', record_id: requestId, record: null },
      ]);
      expect(await personFeed(borut)).toEqual([
        ...borutBefore,
        {
          kind: 'join-request',
          record_id: requestId,
          record: card(admin, requestId, { status: 'declined', askedAt }),
        },
      ]);
      await expectNothingOfTheCrawl(borut, admin);
    });

    it('the first answer counts: a request that does not wait is 409 request_gone', async () => {
      const admin = await adminWithCrawl();
      const other = await adminWithCrawl('Dora');
      const gone = { statusCode: 409, code: 'request_gone' };

      const letInId = await asked(await person('Borut'), admin);
      expect((await answer(admin, admin.crawlId, letInId, 'let-in')).status).toBe(200);
      const declinedId = await asked(await person('Cene'), admin);
      expect((await answer(admin, admin.crawlId, declinedId, 'decline')).status).toBe(200);
      const eva = await person('Eva');
      const cancelledId = await asked(eva, admin);
      expect((await cancel(eva, cancelledId)).status).toBe(204);
      // A request that waits in another crawl is not this crawl's.
      const elsewhereId = await asked(eva, other);
      const crawlBefore = await crawlFeed(admin.crawlId);

      for (const id of [letInId, declinedId, cancelledId, elsewhereId, uuidV7(), 'not-an-id']) {
        for (const what of ['let-in', 'decline']) {
          const res = await answer(admin, admin.crawlId, id, what);
          expect(res.status, `${id} ${what}`).toBe(409);
          expect(res.body).toMatchObject(gone);
        }
      }
      expect(await crawlFeed(admin.crawlId)).toEqual(crawlBefore);
      expect(await requestRows(other.crawlId)).toMatchObject([
        { id: elsewhereId, status: 'waiting' },
      ]);
      expect(await memberIds(admin.crawlId)).toHaveLength(2);
    });

    it('a request that does not wait is 409 request_gone for a plain member too, before not_admin', async () => {
      const admin = await adminWithCrawl();
      const cene = await person('Cene');
      await letIn(admin, cene);
      const declinedId = await asked(await person('Borut'), admin);
      expect((await answer(admin, admin.crawlId, declinedId, 'decline')).status).toBe(200);

      for (const id of [declinedId, uuidV7()]) {
        const res = await answer(cene, admin.crawlId, id, 'let-in');
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ code: 'request_gone' });
      }
    });

    it('someone who was in a crawl that has ended is let in', async () => {
      const admin = await adminWithCrawl();
      const borut = await adminWithCrawl('Borut');
      expect((await end(borut, borut.crawlId)).status).toBe(200);

      await letIn(admin, borut);
      expect(await memberIds(admin.crawlId)).toEqual([admin.personId, borut.personId]);
      expect(await requestRows(admin.crawlId)).toEqual([]);
    });

    it('the last record of a declined or ended request has the crawl as it was when they asked', async () => {
      const admin = await adminWithCrawl();
      const borut = await person('Borut');
      const cene = await person('Cene');
      const declinedId = await asked(borut, admin);
      const endedId = await asked(cene, admin);
      await letIn(admin, await person('Dora'));
      expect((await settings(admin, admin.crawlId, { name: 'Friday' })).status).toBe(200);

      expect((await answer(admin, admin.crawlId, declinedId, 'decline')).status).toBe(200);
      expect((await personFeed(borut)).at(-1)!.record).toMatchObject({
        status: 'declined',
        crawlName: null,
        memberCount: 1,
      });
      expect((await end(admin, admin.crawlId)).status).toBe(200);
      expect((await personFeed(cene)).at(-1)!.record).toMatchObject({
        id: endedId,
        status: 'ended',
        crawlName: null,
        memberCount: 1,
      });
    });

    it('a plain member may answer only when the crawl lets any member in', async () => {
      const admin = await adminWithCrawl();
      const cene = await person('Cene');
      await letIn(admin, cene);
      const borut = await person('Borut');
      const requestId = await asked(borut, admin);

      for (const what of ['let-in', 'decline']) {
        const res = await answer(cene, admin.crawlId, requestId, what);
        expect(res.status).toBe(403);
        expect(res.body).toMatchObject({ statusCode: 403, code: 'not_admin' });
      }
      expect(await requestRows(admin.crawlId)).toMatchObject([{ status: 'waiting' }]);

      expect((await settings(admin, admin.crawlId, { letsIn: 'members' })).status).toBe(200);
      expect((await answer(cene, admin.crawlId, requestId, 'let-in')).status).toBe(200);
      expect(await memberIds(admin.crawlId)).toHaveLength(3);
    });

    it('someone who is not a member gets the 404 of no crawl, whatever the request and the crawl', async () => {
      const admin = await adminWithCrawl();
      const borut = await person('Borut');
      const stranger = await person('Dora');
      const requestId = await asked(borut, admin);
      const notFound = { statusCode: 404, code: 'crawl_not_found', message: 'No such crawl' };

      const tries: [SignedIn, string, string][] = [
        [stranger, admin.crawlId, requestId],
        [stranger, admin.crawlId, uuidV7()],
        [stranger, admin.crawlId, 'not-an-id'],
        [stranger, uuidV7(), requestId],
        [stranger, 'not-an-id', requestId],
        // The requester cannot let themselves in.
        [borut, admin.crawlId, requestId],
      ];
      for (const [device, crawlId, id] of tries) {
        const res = await answer(device, crawlId, id, 'let-in');
        expect(res.status).toBe(404);
        expect(res.body).toEqual(notFound);
      }
      expect(await requestRows(admin.crawlId)).toMatchObject([{ status: 'waiting' }]);

      // Ended: still the same 404 for them, and 409 for the admin.
      expect((await end(admin, admin.crawlId)).status).toBe(200);
      for (const device of [stranger, borut]) {
        const res = await answer(device, admin.crawlId, requestId, 'let-in');
        expect(res.status).toBe(404);
        expect(res.body).toEqual(notFound);
      }
      const ended = await answer(admin, admin.crawlId, requestId, 'let-in');
      expect(ended.status).toBe(409);
      expect(ended.body).toMatchObject({ statusCode: 409, code: 'crawl_ended' });
    });

    it('needs a token and a body of its shape', async () => {
      const admin = await adminWithCrawl();
      const requestId = await asked(await person('Borut'), admin);
      const path = `/crawls/${admin.crawlId}/join-requests/${requestId}/answer`;
      const noToken = await http().post(path).send({ answer: 'let-in' });
      expect(noToken.status).toBe(401);
      for (const bad of [{}, { answer: 'yes' }, { answer: 'let-in', isAdmin: true }]) {
        const res = await as(admin, http().post(path)).send(bad);
        expect(res.status, JSON.stringify(bad)).toBe(400);
        expect(res.body).toMatchObject({ code: 'invalid_request' });
      }
      expect(await requestRows(admin.crawlId)).toMatchObject([{ status: 'waiting' }]);
    });

    it('a requester who is in another crawl by now is not let in: the request goes, 409 request_gone', async () => {
      const admin = await adminWithCrawl();
      const other = await adminWithCrawl('Cene');
      const borut = await person('Borut');
      const requestId = await asked(borut, admin);
      // No call leaves a waiting person in another crawl; the rule is the net under that.
      await ds.query(
        'INSERT INTO crawl_members (crawl_id, person_id, is_admin, joined_at) VALUES ($1, $2, false, $3)',
        [other.crawlId, borut.personId, clock.now()],
      );
      const crawlBefore = await crawlFeed(admin.crawlId);
      const borutBefore = await personFeed(borut);
      const gone = { kind: 'join-request', record_id: requestId, record: null };

      const res = await answer(admin, admin.crawlId, requestId, 'let-in');
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ statusCode: 409, code: 'request_gone' });
      expect(await requestRows(admin.crawlId)).toEqual([]);
      expect(await memberIds(admin.crawlId)).toEqual([admin.personId]);
      expect(await crawlFeed(admin.crawlId)).toEqual([...crawlBefore, gone]);
      expect(await personFeed(borut)).toEqual([...borutBefore, gone]);
    });
  });

  describe('what else touches a request', () => {
    it('a new name is written to the waiting request in the crawl’s feed, and to no declined one', async () => {
      const admin = await adminWithCrawl();
      const borut = await person('Borut');
      const requestId = await asked(borut, admin);
      const askedAt = iso(clock.now());
      const crawlBefore = await crawlFeed(admin.crawlId);
      const borutBefore = await personFeed(borut);
      clock.advance(10);

      await accepted(await push(borut, [{ type: 'set-name', name: 'Bor' }]));
      expect(await crawlFeed(admin.crawlId)).toEqual([
        ...crawlBefore,
        {
          kind: 'join-request',
          record_id: requestId,
          record: {
            id: requestId,
            crawlId: admin.crawlId,
            name: 'Bor',
            askedAt,
            removedEarlier: false,
          },
        },
      ]);
      // Their own feed gets the profile, and the request's record is not written again.
      expect((await personFeed(borut)).slice(borutBefore.length)).toMatchObject([
        { kind: 'profile' },
      ]);

      expect((await answer(admin, admin.crawlId, requestId, 'decline')).status).toBe(200);
      const afterDecline = await crawlFeed(admin.crawlId);
      clock.advance(10);
      await accepted(await push(borut, [{ type: 'set-name', name: 'Borut again' }]));
      expect(await crawlFeed(admin.crawlId)).toEqual(afterDecline);
    });

    it('a start drops the waiting request, with gone in both feeds', async () => {
      const admin = await adminWithCrawl();
      const borut = await person('Borut');
      const requestId = await asked(borut, admin);
      const crawlBefore = await crawlFeed(admin.crawlId);
      const borutBefore = await personFeed(borut);
      const gone = { kind: 'join-request', record_id: requestId, record: null };
      const own = uuidV7();

      await accepted(await push(borut, [{ type: 'start-crawl', crawlId: own }]));
      expect(await requestRows(admin.crawlId)).toEqual([]);
      expect(await crawlFeed(admin.crawlId)).toEqual([...crawlBefore, gone]);
      expect((await personFeed(borut)).slice(borutBefore.length)).toMatchObject([
        gone,
        { kind: 'crawl', record_id: own },
      ]);
      expect((await answer(admin, admin.crawlId, requestId, 'let-in')).status).toBe(409);
    });

    it('a start leaves a declined request as it is; asking with its ID again is 409 already_in_crawl', async () => {
      const admin = await adminWithCrawl();
      const borut = await person('Borut');
      const requestId = await asked(borut, admin);
      expect((await answer(admin, admin.crawlId, requestId, 'decline')).status).toBe(200);
      const borutBefore = await personFeed(borut);

      await accepted(await push(borut, [{ type: 'start-crawl', crawlId: uuidV7() }]));
      expect(await requestRows(admin.crawlId)).toMatchObject([
        { id: requestId, status: 'declined' },
      ]);
      expect(
        (await personFeed(borut)).slice(borutBefore.length).map((change) => change.kind),
      ).not.toContain('join-request');

      const again = await ask(borut, admin.code, requestId);
      expect(again.status).toBe(409);
      expect(again.body).toMatchObject({ code: 'already_in_crawl' });
    });

    it('the end: a waiting person is told it ended, a declined one is told nothing, and no request stays', async () => {
      const admin = await adminWithCrawl();
      const borut = await person('Borut');
      const cene = await person('Cene');
      const waitingId = await asked(borut, admin);
      const askedAt = iso(clock.now());
      const declinedId = await asked(cene, admin);
      expect((await answer(admin, admin.crawlId, declinedId, 'decline')).status).toBe(200);
      const crawlBefore = await crawlFeed(admin.crawlId);
      const borutBefore = await personFeed(borut);
      const ceneBefore = await personFeed(cene);
      clock.advance(300);

      expect((await end(admin, admin.crawlId)).status).toBe(200);

      expect(await requestRows(admin.crawlId)).toEqual([]);
      // The crawl's feed: the waiting request goes first, then the end as before.
      expect((await crawlFeed(admin.crawlId)).slice(crawlBefore.length)).toMatchObject([
        { kind: 'join-request', record_id: waitingId, record: null },
        { kind: 'crawl', record: { endedAt: iso(clock.now()) } },
        { kind: 'crawl-details', record: { inviteCode: null } },
      ]);
      expect(await personFeed(borut)).toEqual([
        ...borutBefore,
        {
          kind: 'join-request',
          record_id: waitingId,
          record: card(admin, waitingId, { status: 'ended', askedAt }),
        },
      ]);
      // The declined one: the request goes, with no record that says why.
      expect(await personFeed(cene)).toEqual([
        ...ceneBefore,
        { kind: 'join-request', record_id: declinedId, record: null },
      ]);
      expect(JSON.stringify(await personFeed(cene))).not.toContain('ended');
      for (const outsider of [borut, cene]) await expectNothingOfTheCrawl(outsider, admin);
      // Neither got the crawl's record that the members got.
      expect((await personFeed(admin)).at(-1)).toMatchObject({ kind: 'crawl' });
    });

    it('"Who lets people in" writes each waiting person’s record again, and no declined one', async () => {
      const admin = await adminWithCrawl();
      const dora = await person('Dora');
      await letIn(admin, dora);
      const borut = await person('Borut');
      const cene = await person('Cene');
      const waitingId = await asked(borut, admin);
      const askedAt = iso(clock.now());
      const declinedId = await asked(cene, admin);
      expect((await answer(admin, admin.crawlId, declinedId, 'decline')).status).toBe(200);

      // The name alone writes nothing to anyone who waits.
      const borutBefore = await personFeed(borut);
      const ceneBefore = await personFeed(cene);
      expect((await settings(admin, admin.crawlId, { name: 'Stag' })).status).toBe(200);
      expect(await personFeed(borut)).toEqual(borutBefore);

      clock.advance(60);
      expect((await settings(admin, admin.crawlId, { letsIn: 'members' })).status).toBe(200);
      expect(await personFeed(borut)).toEqual([
        ...borutBefore,
        {
          kind: 'join-request',
          record_id: waitingId,
          record: card(admin, waitingId, {
            answeredBy: 'members',
            crawlName: 'Stag',
            memberCount: 2,
            askedAt,
          }),
        },
      ]);
      expect(await personFeed(cene)).toEqual(ceneBefore);
      // The same value again writes nothing.
      expect((await settings(admin, admin.crawlId, { letsIn: 'members' })).status).toBe(200);
      expect(await personFeed(borut)).toHaveLength(borutBefore.length + 1);
      await expectNothingOfTheCrawl(borut, admin, [dora]);
    });
  });
});
