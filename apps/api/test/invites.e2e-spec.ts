import {
  INVITE_MISSES_MAX,
  INVITE_MISS_WINDOW_SECONDS,
  inviteCodeSchema,
  lookUpInviteResponseSchema,
} from '@izi-crawler/shared';
import type { INestApplication } from '@nestjs/common';
import request, { type Response } from 'supertest';
import type { DataSource } from 'typeorm';
import type { InviteCodes } from '../src/crawls/invite-codes.js';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import { type TestDevice, registeredDevice, uuidV7 } from './support/device.js';
import { type HeldTransaction, holdTransaction, waitForWaiting } from './support/locks.js';

type SignedIn = TestDevice & { token: string };
type Change = { seq: string; kind: string; record_id: string; record: Record<string, unknown> };

// Two codes of the right shape that no test's random code is likely to be.
const TAKEN = 'AAAAAA';
const FREE = 'BBBBBB';
// Wrong codes: right in shape, and no crawl has them.
const wrong = (n: number) =>
  `ZZZZ${'23456789ABCDEFGHJKLMNPQRSTUVWXYZ'[n % 32]}${'23456789'[n % 8]}`;

describe('invites', () => {
  let app: INestApplication;
  let ds: DataSource;
  let clock: FakeClock;
  let codes: InviteCodes;
  let held: HeldTransaction[] = [];
  /** What the API logged as a warning during the test. */
  let warnings: string[] = [];

  beforeAll(async () => {
    ({ app, ds, clock } = await bootTestApp());
    // The class the app was booted with: the module graph is imported fresh for each boot.
    const { InviteCodes: Booted } = await import('../src/crawls/invite-codes.js');
    codes = app.get(Booted);
    const quiet = () => undefined;
    app.useLogger({
      log: quiet,
      error: quiet,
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
    vi.restoreAllMocks();
    // A failed test must not leave a lock for the next one.
    for (const one of held) await one.release().catch(() => undefined);
    held = [];
  });

  const iso = (date: Date) => date.toISOString();

  /** Sends the request now; supertest sends only when the request is awaited. */
  const sent = (req: PromiseLike<Response>): Promise<Response> => Promise.resolve(req);

  const push = (device: SignedIn, actions: unknown[]) =>
    request(app.getHttpServer())
      .post('/sync/push')
      .set('Authorization', `Bearer ${device.token}`)
      .send({ sentAt: iso(clock.now()), actions });

  const startCrawl = () => ({
    id: uuidV7(),
    type: 'start-crawl',
    happenedAt: iso(clock.now()),
    crawlId: uuidV7(),
  });

  const lookUp = (device: SignedIn, body: unknown) =>
    request(app.getHttpServer())
      .post('/invites/lookup')
      .set('Authorization', `Bearer ${device.token}`)
      .send(body as object);

  const end = (device: SignedIn, crawlId: string) =>
    request(app.getHttpServer())
      .post(`/crawls/${crawlId}/end`)
      .set('Authorization', `Bearer ${device.token}`);

  async function named(name: string): Promise<SignedIn> {
    const device = await registeredDevice(app);
    const res = await push(device, [
      { id: uuidV7(), type: 'set-name', happenedAt: iso(clock.now()), name },
    ]);
    expect(res.body.results[0].status).toBe('accepted');
    return device;
  }

  /** Starts a crawl for the device and answers with its ID and the code the server made. */
  async function started(device: SignedIn): Promise<{ crawlId: string; code: string }> {
    const action = startCrawl();
    const res = await push(device, [action]);
    expect(res.body.results[0].status).toBe('accepted');
    return { crawlId: action.crawlId, code: (await crawlRow(action.crawlId)).invite_code! };
  }

  async function crawlRow(
    crawlId: string,
  ): Promise<{ invite_code: string | null; lets_in: string; started_by: string | null }> {
    const rows: { invite_code: string | null; lets_in: string; started_by: string | null }[] =
      await ds.query('SELECT invite_code, lets_in, started_by FROM crawls WHERE id = $1', [
        crawlId,
      ]);
    return rows[0]!;
  }

  const crawlFeed = (crawlId: string): Promise<Change[]> =>
    ds.query(
      'SELECT seq, kind, record_id, record FROM crawl_changes WHERE crawl_id = $1 ORDER BY seq',
      [crawlId],
    );

  const personFeed = (personId: string): Promise<Change[]> =>
    ds.query(
      'SELECT seq, kind, record_id, record FROM person_changes WHERE person_id = $1 ORDER BY seq',
      [personId],
    );

  /** The device's count of wrong codes, and the start of its window. */
  async function misses(device: TestDevice): Promise<{ count: number; windowAt: Date | null }> {
    const rows: { invite_misses: number; invite_miss_window_at: Date | null }[] = await ds.query(
      'SELECT invite_misses, invite_miss_window_at FROM devices WHERE id = $1',
      [device.deviceId],
    );
    return { count: rows[0]!.invite_misses, windowAt: rows[0]!.invite_miss_window_at };
  }

  /** Tries `count` wrong codes one after another and checks each is a 404. */
  async function miss(device: SignedIn, count: number, from = 0): Promise<void> {
    for (let n = from; n < from + count; n++) {
      const res = await lookUp(device, { code: wrong(n) });
      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ statusCode: 404, code: 'invite_not_found' });
    }
  }

  const expectTooMany = (res: Response) => {
    expect(res.status).toBe(429);
    expect(res.body).toMatchObject({ statusCode: 429, code: 'too_many_tries' });
  };

  describe('the code made at the start', () => {
    it('a started crawl has a code of the right shape, lets admins in and knows who started it', async () => {
      const device = await named('Ana');
      const { crawlId, code } = await started(device);
      expect(inviteCodeSchema.safeParse(code).success).toBe(true);
      expect(await crawlRow(crawlId)).toEqual({
        invite_code: code,
        lets_in: 'admins',
        started_by: device.personId,
      });
      const feed = await crawlFeed(crawlId);
      expect(feed.map((c) => c.kind)).toEqual(['crawl', 'member', 'crawl-details']);
      expect(feed[2]).toMatchObject({
        record_id: crawlId,
        record: { crawlId, inviteCode: code, letsIn: 'admins', startedByName: 'Ana' },
      });
      // The code is in the crawl's feed only, never in the person's.
      expect(JSON.stringify(await personFeed(device.personId))).not.toContain(code);
    });

    it('two crawls get two codes', async () => {
      const a = await started(await registeredDevice(app));
      const b = await started(await registeredDevice(app));
      expect(a.code).not.toBe(b.code);
    });

    it('a code that a crawl has is passed over for another', async () => {
      const first = await started(await registeredDevice(app));
      const make = vi.spyOn(codes, 'make').mockReturnValueOnce(first.code).mockReturnValue(FREE);
      const second = await started(await registeredDevice(app));
      expect(second.code).toBe(FREE);
      expect(make).toHaveBeenCalledTimes(2);
    });

    it('the code of a crawl that has ended can be given again', async () => {
      const device = await registeredDevice(app);
      const first = await started(device);
      expect((await end(device, first.crawlId)).status).toBe(200);
      vi.spyOn(codes, 'make').mockReturnValue(first.code);
      const second = await started(device);
      expect(second.code).toBe(first.code);
    });

    it('a start that finds every code taken is answered 503 try_again, writes nothing, and is accepted when sent again', async () => {
      const first = await started(await registeredDevice(app));
      const device = await registeredDevice(app);
      const feedBefore = (await personFeed(device.personId)).length;
      const make = vi.spyOn(codes, 'make').mockReturnValue(first.code);

      const action = startCrawl();
      const res = await push(device, [action]);
      expect(res.status).toBe(503);
      expect(res.body).toMatchObject({ statusCode: 503, code: 'try_again' });
      // Three tries of the transaction, five looks each.
      expect(make).toHaveBeenCalledTimes(15);
      expect(await ds.query('SELECT 1 FROM crawls WHERE id = $1', [action.crawlId])).toEqual([]);
      expect(
        await ds.query('SELECT 1 FROM processed_actions WHERE action_id = $1', [action.id]),
      ).toEqual([]);
      expect(await personFeed(device.personId)).toHaveLength(feedBefore);

      make.mockRestore();
      const again = await push(device, [action]);
      expect(again.body).toEqual({ results: [{ id: action.id, status: 'accepted' }] });
      expect((await crawlRow(action.crawlId)).invite_code).not.toBe(first.code);
    });

    it('two starts that pick one code at the same moment: the later one is run again with another code', async () => {
      const device = await registeredDevice(app);
      const feedBefore = (await personFeed(device.personId)).length;
      // Another start has picked the code and has not committed: the look does not see it.
      const other = await holdTransaction(ds);
      held.push(other);
      await other.query(
        'INSERT INTO crawls (id, started_at, created_at, invite_code) VALUES ($1, $2, $2, $3)',
        [uuidV7(), clock.now(), TAKEN],
      );
      const make = vi
        .spyOn(codes, 'make')
        .mockReturnValueOnce(TAKEN)
        .mockReturnValueOnce(TAKEN)
        .mockReturnValue(FREE);

      const action = startCrawl();
      const pushing = sent(push(device, [action]));
      // The insert waits on the unique index for the other transaction to end.
      await waitForWaiting(ds, /INSERT INTO "crawls"/);
      await other.release();

      const res = await pushing;
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ results: [{ id: action.id, status: 'accepted' }] });
      // First try: the code clashed. Second try: the look saw it taken, and picked another.
      expect(make).toHaveBeenCalledTimes(3);
      expect((await crawlRow(action.crawlId)).invite_code).toBe(FREE);
      // The try that failed left nothing behind.
      const feed = await crawlFeed(action.crawlId);
      expect(feed.map((c) => Number(c.seq))).toEqual([1, 2, 3]);
      expect(await personFeed(device.personId)).toHaveLength(feedBefore + 1);
      const stored: unknown[] = await ds.query(
        'SELECT 1 FROM processed_actions WHERE action_id = $1',
        [action.id],
      );
      expect(stored).toHaveLength(1);
      expect(warnings.filter((one) => one.includes('deadlock'))).toEqual([]);
    });
  });

  describe('POST /invites/lookup', () => {
    it('a right code gives the name, the start, who started it and the member count, and no ID', async () => {
      const ana = await named('Ana');
      const startedAt = iso(clock.now());
      const { crawlId, code } = await started(ana);
      const stranger = await registeredDevice(app);

      const res = await lookUp(stranger, { code });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        crawl: { name: null, startedAt, startedByName: 'Ana', memberCount: 1 },
      });
      expect(lookUpInviteResponseSchema.parse(res.body)).toEqual(res.body);
      const text = JSON.stringify(res.body);
      expect(text).not.toContain(crawlId);
      expect(text).not.toContain(ana.personId);
      expect(text).not.toContain(code);
    });

    it('the card follows the crawl: its name, its members and the starter’s name now', async () => {
      const ana = await named('Ana');
      const { crawlId, code } = await started(ana);
      const bea = await registeredDevice(app);
      await ds.query(
        'INSERT INTO crawl_members (crawl_id, person_id, is_admin, joined_at) VALUES ($1, $2, false, $3)',
        [crawlId, bea.personId, clock.now()],
      );
      await ds.query(`UPDATE crawls SET name = 'Stag night' WHERE id = $1`, [crawlId]);
      const renamed = await push(ana, [
        { id: uuidV7(), type: 'set-name', happenedAt: iso(clock.now()), name: 'Ana B' },
      ]);
      expect(renamed.body.results[0].status).toBe('accepted');

      const res = await lookUp(await registeredDevice(app), { code });
      expect(res.body.crawl).toMatchObject({
        name: 'Stag night',
        startedByName: 'Ana B',
        memberCount: 2,
      });
    });

    it('a member can look their own crawl’s code up', async () => {
      const ana = await registeredDevice(app);
      const { code } = await started(ana);
      const res = await lookUp(ana, { code });
      expect(res.status).toBe(200);
      expect(res.body.crawl).toMatchObject({ startedByName: null, memberCount: 1 });
    });

    it('a wrong code is 404 invite_not_found and is counted against the device', async () => {
      const device = await registeredDevice(app);
      const res = await lookUp(device, { code: wrong(0) });
      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ statusCode: 404, code: 'invite_not_found' });
      expect(await misses(device)).toEqual({ count: 1, windowAt: clock.now() });
    });

    it('the code of a crawl that has ended is not found, like a wrong code, and counted', async () => {
      const ana = await registeredDevice(app);
      const { crawlId, code } = await started(ana);
      expect((await end(ana, crawlId)).status).toBe(200);
      const stranger = await registeredDevice(app);
      const ended = await lookUp(stranger, { code });
      const never = await lookUp(stranger, { code: wrong(1) });
      expect(ended.status).toBe(404);
      expect(ended.body).toEqual(never.body);
      expect((await misses(stranger)).count).toBe(2);
    });

    it('right codes are not counted, between wrong ones either', async () => {
      const { code } = await started(await registeredDevice(app));
      const device = await registeredDevice(app);
      for (let n = 0; n < 3; n++) expect((await lookUp(device, { code })).status).toBe(200);
      expect((await misses(device)).count).toBe(0);
      await miss(device, 4);
      for (let n = 0; n < INVITE_MISSES_MAX + 2; n++) {
        expect((await lookUp(device, { code })).status).toBe(200);
      }
      expect((await misses(device)).count).toBe(4);
    });

    it('after ten wrong codes the eleventh try is 429 too_many_tries, with a right code too', async () => {
      expect(INVITE_MISSES_MAX).toBe(10);
      const { code } = await started(await registeredDevice(app));
      const device = await registeredDevice(app);
      await miss(device, INVITE_MISSES_MAX);

      expectTooMany(await lookUp(device, { code: wrong(11) }));
      const right = await lookUp(device, { code });
      expectTooMany(right);
      expect(JSON.stringify(right.body)).not.toContain('startedByName');
      // A refused try is not counted on top.
      expect((await misses(device)).count).toBe(INVITE_MISSES_MAX);
    });

    it('the limit is the device’s own: another device looks up as before', async () => {
      const { code } = await started(await registeredDevice(app));
      const blocked = await registeredDevice(app);
      await miss(blocked, INVITE_MISSES_MAX);
      expectTooMany(await lookUp(blocked, { code }));

      const other = await registeredDevice(app);
      expect((await lookUp(other, { code })).status).toBe(200);
      await miss(other, 1);
    });

    it('when the window has passed the device may try again, and the count starts at one', async () => {
      expect(INVITE_MISS_WINDOW_SECONDS).toBe(600);
      const { code } = await started(await registeredDevice(app));
      const device = await registeredDevice(app);
      await miss(device, INVITE_MISSES_MAX);

      clock.advance(INVITE_MISS_WINDOW_SECONDS - 1);
      expectTooMany(await lookUp(device, { code }));

      clock.advance(1);
      expect((await lookUp(device, { code })).status).toBe(200);
      expect((await misses(device)).count).toBe(0);
      await miss(device, 1);
      expect(await misses(device)).toEqual({ count: 1, windowAt: clock.now() });
    });

    it('the window starts with the first wrong code and does not move with later ones', async () => {
      const device = await registeredDevice(app);
      const firstMissAt = clock.now();
      await miss(device, 1);
      clock.advance(INVITE_MISS_WINDOW_SECONDS - 60);
      await miss(device, INVITE_MISSES_MAX - 1, 1);
      expect(await misses(device)).toEqual({ count: INVITE_MISSES_MAX, windowAt: firstMissAt });
      expectTooMany(await lookUp(device, { code: wrong(20) }));

      // Ten minutes after the first miss, not after the last.
      clock.advance(60);
      await miss(device, 1, 21);
      expect(await misses(device)).toEqual({ count: 1, windowAt: clock.now() });
    });

    it('twenty wrong codes sent at the same moment: ten are answered 404 and ten 429', async () => {
      const device = await registeredDevice(app);
      const answers = await Promise.all(
        Array.from({ length: 20 }, (_, n) => sent(lookUp(device, { code: wrong(n) }))),
      );
      const statuses = answers.map((res) => res.status).sort();
      expect(statuses).toEqual([...Array(10).fill(404), ...Array(10).fill(429)]);
      expect((await misses(device)).count).toBe(INVITE_MISSES_MAX);
    });

    it('a device at nine misses that sends one wrong and many right codes at once gets no more than its limit allows', async () => {
      const { code } = await started(await registeredDevice(app));
      const device = await registeredDevice(app);
      await miss(device, INVITE_MISSES_MAX - 1);
      const answers = await Promise.all([
        sent(lookUp(device, { code: wrong(30) })),
        ...Array.from({ length: 5 }, () => sent(lookUp(device, { code }))),
      ]);
      // Whatever the order: the wrong code is counted only when it was answered as wrong, and
      // every right code's try was given back.
      expect([404, 429]).toContain(answers[0]!.status);
      for (const res of answers.slice(1)) expect([200, 429]).toContain(res.status);
      expect((await misses(device)).count).toBe(
        INVITE_MISSES_MAX - 1 + (answers[0]!.status === 404 ? 1 : 0),
      );
    });

    it('a right code starts no window: the window begins with the wrong code that comes later', async () => {
      const { code } = await started(await registeredDevice(app));
      const device = await registeredDevice(app);
      expect((await lookUp(device, { code })).status).toBe(200);
      expect(await misses(device)).toEqual({ count: 0, windowAt: null });

      clock.advance(300);
      await miss(device, 1);
      expect(await misses(device)).toEqual({ count: 1, windowAt: clock.now() });
      // A right code in a window that has a miss leaves the window where it is.
      const missAt = clock.now();
      clock.advance(60);
      expect((await lookUp(device, { code })).status).toBe(200);
      expect(await misses(device)).toEqual({ count: 1, windowAt: missAt });
    });

    it('many right codes sent at the same moment: none is counted when all are answered', async () => {
      const { code } = await started(await registeredDevice(app));
      const device = await registeredDevice(app);
      const answers = await Promise.all(
        Array.from({ length: 20 }, () => sent(lookUp(device, { code }))),
      );
      // A try holds its place until its answer is known, so some may be told to wait: accepted.
      for (const res of answers) expect([200, 429]).toContain(res.status);
      expect(answers.some((res) => res.status === 200)).toBe(true);
      expect(await misses(device)).toEqual({ count: 0, windowAt: null });
    });

    it('a device that is gone by the time its try is counted gets 401', async () => {
      const { InvitesService } = await import('../src/crawls/invites.service.js');
      const gone = { deviceId: uuidV7(), personId: uuidV7() };
      await expect(app.get(InvitesService).lookUp(gone, 'K7P2QX')).rejects.toMatchObject({
        status: 401,
        response: { code: 'token_invalid' },
      });
    });

    it('a look that fails is no miss', async () => {
      const { InvitesService } = await import('../src/crawls/invites.service.js');
      const device = await registeredDevice(app);
      await miss(device, 1);
      const real = ds.query.bind(ds);
      const query = vi
        .spyOn(ds, 'query')
        .mockImplementation((sql: string, ...rest: unknown[]) =>
          sql.includes('FROM crawls c LEFT JOIN')
            ? Promise.reject(new Error('the connection was lost'))
            : (real as (...args: unknown[]) => Promise<unknown>)(sql, ...rest),
        );
      const identity = { deviceId: device.deviceId, personId: device.personId };
      await expect(app.get(InvitesService).lookUp(identity, 'K7P2QX')).rejects.toThrow(
        'the connection was lost',
      );
      query.mockRestore();
      expect((await misses(device)).count).toBe(1);
    });

    it('a crawl that ended with its code still on it (the API of the version before) is not found', async () => {
      const ana = await registeredDevice(app);
      const { crawlId, code } = await started(ana);
      await ds.query('UPDATE crawls SET ended_at = $2 WHERE id = $1', [crawlId, clock.now()]);
      expect((await crawlRow(crawlId)).invite_code).toBe(code);
      const res = await lookUp(await registeredDevice(app), { code });
      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ code: 'invite_not_found' });
    });

    it.each([
      ['lower case', { code: 'abcdef' }],
      ['five characters', { code: 'ABCDE' }],
      ['seven characters', { code: 'ABCDEFG' }],
      ['a character that is not in the alphabet', { code: 'ABCDE0' }],
      ['no code', {}],
      ['a number', { code: 234567 }],
      ['an unknown key', { code: TAKEN, crawlId: uuidV7() }],
    ])('%s is 400 invalid_request and no miss', async (_name, body) => {
      const device = await registeredDevice(app);
      const res = await lookUp(device, body);
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ statusCode: 400, code: 'invalid_request' });
      expect((await misses(device)).count).toBe(0);
    });

    it('a look-up without a token is 401 token_missing', async () => {
      const { code } = await started(await registeredDevice(app));
      const res = await request(app.getHttpServer()).post('/invites/lookup').send({ code });
      expect(res.status).toBe(401);
      expect(res.body).toMatchObject({ statusCode: 401, code: 'token_missing' });
    });
  });
});
