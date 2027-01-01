import { endCrawlResponseSchema } from '@izi-crawler/shared';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import { type TestDevice, registeredDevice, uuidV7 } from './support/device.js';

type SignedIn = TestDevice & { token: string };
type TestAction = Record<string, unknown> & { id: string };
type Change = { kind: string; record_id: string; record: Record<string, unknown> | null };

describe('starting and ending a crawl', () => {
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
  const minutes = (n: number) => n * 60_000;

  const push = (device: SignedIn, actions: unknown[], sentAt: Date = clock.now()) =>
    request(app.getHttpServer())
      .post('/sync/push')
      .set('Authorization', `Bearer ${device.token}`)
      .send({ sentAt: iso(sentAt), actions });

  const end = (device: SignedIn, crawlId: string) =>
    request(app.getHttpServer())
      .post(`/crawls/${crawlId}/end`)
      .set('Authorization', `Bearer ${device.token}`);

  const startCrawl = (extra: Record<string, unknown> = {}): TestAction & { crawlId: string } => ({
    id: uuidV7(),
    type: 'start-crawl',
    happenedAt: iso(clock.now()),
    crawlId: uuidV7(),
    ...extra,
  });

  const setName = (name: string, extra: Record<string, unknown> = {}): TestAction => ({
    id: uuidV7(),
    type: 'set-name',
    happenedAt: iso(clock.now()),
    name,
    ...extra,
  });

  const accepted = (action: TestAction) => ({ id: action.id, status: 'accepted' });

  /** Starts a crawl for the device and checks it was accepted. */
  async function started(device: SignedIn): Promise<string> {
    const action = startCrawl();
    const res = await push(device, [action]);
    expect(res.body).toEqual({ results: [accepted(action)] });
    return action.crawlId;
  }

  /** Makes the device a member of the crawl who is not an admin (joining is a later feature). */
  async function addMember(crawlId: string, device: SignedIn): Promise<void> {
    await ds.query(
      'INSERT INTO crawl_members (crawl_id, person_id, is_admin, joined_at) VALUES ($1, $2, false, $3)',
      [crawlId, device.personId, clock.now()],
    );
  }

  /** The crawl's row: its invite code, who lets people in and who started it. */
  async function crawlSettings(
    crawlId: string,
  ): Promise<{ invite_code: string | null; lets_in: string; started_by: string | null }> {
    const rows: { invite_code: string | null; lets_in: string; started_by: string | null }[] =
      await ds.query('SELECT invite_code, lets_in, started_by FROM crawls WHERE id = $1', [
        crawlId,
      ]);
    return rows[0]!;
  }

  async function crawlRows(): Promise<
    { id: string; name: string | null; started_at: Date; ended_at: Date | null }[]
  > {
    return ds.query('SELECT id, name, started_at, ended_at FROM crawls ORDER BY started_at');
  }

  async function memberRows(
    crawlId: string,
  ): Promise<{ person_id: string; is_admin: boolean; joined_at: Date }[]> {
    return ds.query(
      'SELECT person_id, is_admin, joined_at FROM crawl_members WHERE crawl_id = $1',
      [crawlId],
    );
  }

  async function crawlFeed(crawlId: string): Promise<Change[]> {
    return ds.query(
      'SELECT kind, record_id, record FROM crawl_changes WHERE crawl_id = $1 ORDER BY seq',
      [crawlId],
    );
  }

  /** The person's feed without registration's first profile change. */
  async function personFeed(personId: string): Promise<Change[]> {
    const rows: Change[] = await ds.query(
      'SELECT kind, record_id, record FROM person_changes WHERE person_id = $1 ORDER BY seq',
      [personId],
    );
    return rows.slice(1);
  }

  describe('start-crawl', () => {
    it("creates the crawl with the device's ID and start time, and the starter as member and admin", async () => {
      const device = await registeredDevice(app);
      const action = startCrawl();
      const res = await push(device, [action]);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ results: [accepted(action)] });

      expect(await crawlRows()).toEqual([
        { id: action.crawlId, name: null, started_at: clock.now(), ended_at: null },
      ]);
      expect(await memberRows(action.crawlId)).toEqual([
        { person_id: device.personId, is_admin: true, joined_at: clock.now() },
      ]);

      const crawlRecord = {
        id: action.crawlId,
        name: null,
        startedAt: iso(clock.now()),
        endedAt: null,
      };
      expect(await crawlFeed(action.crawlId)).toEqual([
        { kind: 'crawl', record_id: action.crawlId, record: crawlRecord },
        {
          kind: 'member',
          record_id: device.personId,
          record: {
            crawlId: action.crawlId,
            personId: device.personId,
            name: null,
            isAdmin: true,
            joinedAt: iso(clock.now()),
          },
        },
        {
          kind: 'crawl-details',
          record_id: action.crawlId,
          record: {
            crawlId: action.crawlId,
            inviteCode: (await crawlSettings(action.crawlId)).invite_code,
            letsIn: 'admins',
            startedByName: null,
          },
        },
      ]);
      expect(await personFeed(device.personId)).toEqual([
        { kind: 'crawl', record_id: action.crawlId, record: { ...crawlRecord, leftAt: null } },
      ]);
    });

    it('a second start while in a crawl is refused with "You are already in a crawl"', async () => {
      const device = await registeredDevice(app);
      await started(device);
      const second = startCrawl();
      const res = await push(device, [second]);
      expect(res.body).toEqual({
        results: [
          {
            id: second.id,
            status: 'refused',
            code: 'already_in_crawl',
            reason: 'You are already in a crawl',
          },
        ],
      });
      expect(await crawlRows()).toHaveLength(1);
    });

    it('a start after the first crawl ended is accepted', async () => {
      const device = await registeredDevice(app);
      const first = await started(device);
      expect((await end(device, first)).status).toBe(200);
      clock.advance(60);
      const second = await started(device);
      expect(second).not.toBe(first);
      expect(await crawlRows()).toHaveLength(2);
    });

    it('two pushes at the same moment, each starting a crawl: one accepted, one refused', async () => {
      const device = await registeredDevice(app);
      const a = startCrawl();
      const b = startCrawl();
      const [resA, resB] = await Promise.all([push(device, [a]), push(device, [b])]);
      const results = [...resA.body.results, ...resB.body.results] as {
        status: string;
        code?: string;
      }[];
      expect(results.filter((r) => r.status === 'accepted')).toHaveLength(1);
      expect(results.filter((r) => r.code === 'already_in_crawl')).toHaveLength(1);
      expect(await crawlRows()).toHaveLength(1);
    });

    it('a start with a crawl ID that exists is refused with invalid_action', async () => {
      const first = await registeredDevice(app);
      const other = await registeredDevice(app);
      const crawlId = await started(first);
      const action = startCrawl({ crawlId });
      const res = await push(other, [action]);
      expect(res.body).toEqual({
        results: [
          {
            id: action.id,
            status: 'refused',
            code: 'invalid_action',
            reason: 'This could not be read',
          },
        ],
      });
      expect(await memberRows(crawlId)).toEqual([
        expect.objectContaining({ person_id: first.personId }),
      ]);
    });

    it('a repeated start makes one crawl', async () => {
      const device = await registeredDevice(app);
      const action = startCrawl();
      await push(device, [action]);
      clock.advance(60);
      const again = await push(device, [action]);
      expect(again.body).toEqual({ results: [accepted(action)] });
      expect(await crawlRows()).toHaveLength(1);
      expect(await memberRows(action.crawlId)).toHaveLength(1);
      expect(await crawlFeed(action.crawlId)).toHaveLength(3);
    });

    it('a start made 3 hours "ahead" is stored at the corrected time', async () => {
      const device = await registeredDevice(app);
      const now = clock.now().getTime();
      const deviceNow = now + minutes(180);
      const action = startCrawl({ happenedAt: iso(new Date(deviceNow - minutes(5))) });
      const res = await push(device, [action], new Date(deviceNow));
      expect(res.body).toEqual({ results: [accepted(action)] });
      const corrected = new Date(now - minutes(5));
      expect((await crawlRows())[0]!.started_at).toEqual(corrected);
      expect((await memberRows(action.crawlId))[0]!.joined_at).toEqual(corrected);
    });
  });

  describe('POST /crawls/:crawlId/end', () => {
    it('an admin ends the crawl', async () => {
      const admin = await registeredDevice(app);
      const member = await registeredDevice(app);
      const crawlId = await started(admin);
      await addMember(crawlId, member);
      const startedAt = iso(clock.now());
      clock.advance(600);

      const res = await end(admin, crawlId);
      expect(res.status).toBe(200);
      const record = { id: crawlId, name: null, startedAt, endedAt: iso(clock.now()) };
      expect(res.body).toEqual({ crawl: record });
      expect((await crawlRows())[0]!.ended_at).toEqual(clock.now());

      const change = { kind: 'crawl', record_id: crawlId, record };
      expect((await crawlFeed(crawlId)).slice(-2)).toEqual([
        change,
        {
          kind: 'crawl-details',
          record_id: crawlId,
          record: { crawlId, inviteCode: null, letsIn: 'admins', startedByName: null },
        },
      ]);
      expect((await crawlSettings(crawlId)).invite_code).toBeNull();
      // In a person's own feed the record also says that they have not left.
      const mine = { ...change, record: { ...record, leftAt: null } };
      expect((await personFeed(admin.personId)).at(-1)).toEqual(mine);
      expect(await personFeed(member.personId)).toEqual([mine]);
    });

    it('the end answer parses with endCrawlResponseSchema', async () => {
      const device = await registeredDevice(app);
      const res = await end(device, await started(device));
      expect(endCrawlResponseSchema.safeParse(res.body).success).toBe(true);
    });

    it('ending an ended crawl is 200 with the same endedAt and writes no change', async () => {
      const device = await registeredDevice(app);
      const crawlId = await started(device);
      const first = await end(device, crawlId);
      const crawlBefore = (await crawlFeed(crawlId)).length;
      const personBefore = (await personFeed(device.personId)).length;
      clock.advance(600);

      const second = await end(device, crawlId);
      expect(second.status).toBe(200);
      expect(second.body).toEqual(first.body);
      expect(await crawlFeed(crawlId)).toHaveLength(crawlBefore);
      expect(await personFeed(device.personId)).toHaveLength(personBefore);
    });

    it('a member who is not an admin gets 403 not_admin', async () => {
      const admin = await registeredDevice(app);
      const member = await registeredDevice(app);
      const crawlId = await started(admin);
      await addMember(crawlId, member);
      const res = await end(member, crawlId);
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ statusCode: 403, code: 'not_admin' });
      expect((await crawlRows())[0]!.ended_at).toBeNull();
    });

    it('someone who is not in the crawl gets 404 crawl_not_found', async () => {
      const admin = await registeredDevice(app);
      const stranger = await registeredDevice(app);
      const crawlId = await started(admin);
      const res = await end(stranger, crawlId);
      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ statusCode: 404, code: 'crawl_not_found' });
      expect((await crawlRows())[0]!.ended_at).toBeNull();
    });

    it('an unknown crawl ID is 404', async () => {
      const device = await registeredDevice(app);
      const res = await end(device, uuidV7());
      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ statusCode: 404, code: 'crawl_not_found' });
    });

    it('a crawl ID that is not a UUID is 404', async () => {
      const device = await registeredDevice(app);
      const res = await end(device, 'not-a-crawl');
      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ statusCode: 404, code: 'crawl_not_found' });
    });

    it('ending without a token is 401 token_missing', async () => {
      const res = await request(app.getHttpServer()).post(`/crawls/${uuidV7()}/end`);
      expect(res.status).toBe(401);
      expect(res.body).toMatchObject({ statusCode: 401, code: 'token_missing' });
    });
  });

  it("a new name writes a member change in the person's crawl", async () => {
    const device = await registeredDevice(app);
    const crawlId = await started(device);
    const joinedAt = iso(clock.now());
    clock.advance(60);
    const action = setName('Ana');
    expect((await push(device, [action])).body).toEqual({ results: [accepted(action)] });
    expect((await crawlFeed(crawlId)).at(-1)).toEqual({
      kind: 'member',
      record_id: device.personId,
      record: { crawlId, personId: device.personId, name: 'Ana', isAdmin: true, joinedAt },
    });
  });

  it('a new name after the end writes nothing into the ended crawl, only into the one that is on', async () => {
    const device = await registeredDevice(app);
    const ended = await started(device);
    expect((await end(device, ended)).status).toBe(200);
    const endedFeed = await crawlFeed(ended);
    clock.advance(60);
    const on = await started(device);
    const joinedAt = iso(clock.now());
    clock.advance(60);

    const action = setName('Ana');
    expect((await push(device, [action])).body).toEqual({ results: [accepted(action)] });
    expect(await crawlFeed(ended)).toEqual(endedFeed);
    expect((await crawlFeed(on)).at(-1)).toEqual({
      kind: 'member',
      record_id: device.personId,
      record: { crawlId: on, personId: device.personId, name: 'Ana', isAdmin: true, joinedAt },
    });
  });
});
