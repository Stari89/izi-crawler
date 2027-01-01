import { type PullResponse, crawlSettingsResponseSchema } from '@izi-crawler/shared';
import type { INestApplication } from '@nestjs/common';
import request, { type Response } from 'supertest';
import type { DataSource } from 'typeorm';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import { type TestDevice, registeredDevice, uuidV7 } from './support/device.js';
import {
  type HeldTransaction,
  holdTransaction,
  settlesWithin,
  waitForWaiting,
} from './support/locks.js';

type SignedIn = TestDevice & { token: string };
type Change = { kind: string; record_id: string; record: Record<string, unknown> | null };

describe('POST /crawls/:crawlId/settings', () => {
  let app: INestApplication;
  let ds: DataSource;
  let clock: FakeClock;
  let held: HeldTransaction[] = [];
  let warnings: string[] = [];

  beforeAll(async () => {
    ({ app, ds, clock } = await bootTestApp());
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
    for (const one of held) await one.release().catch(() => undefined);
    held = [];
  });

  const iso = (date: Date) => date.toISOString();
  const sent = (req: PromiseLike<Response>): Promise<Response> => Promise.resolve(req);

  const push = (device: SignedIn, actions: unknown[]) =>
    request(app.getHttpServer())
      .post('/sync/push')
      .set('Authorization', `Bearer ${device.token}`)
      .send({ sentAt: iso(clock.now()), actions });

  const settings = (device: SignedIn, crawlId: string, body: unknown) =>
    request(app.getHttpServer())
      .post(`/crawls/${crawlId}/settings`)
      .set('Authorization', `Bearer ${device.token}`)
      .send(body as object);

  const end = (device: SignedIn, crawlId: string) =>
    request(app.getHttpServer())
      .post(`/crawls/${crawlId}/end`)
      .set('Authorization', `Bearer ${device.token}`);

  async function pull(device: SignedIn, crawlId: string): Promise<PullResponse> {
    const res = await request(app.getHttpServer())
      .post('/sync/pull')
      .set('Authorization', `Bearer ${device.token}`)
      .send({ person: { after: 0 }, crawls: [{ crawlId, after: 0 }] });
    expect(res.status).toBe(200);
    return res.body as PullResponse;
  }

  /** A person with the name "Ana" who started a crawl. */
  async function adminWithCrawl(): Promise<SignedIn & { crawlId: string; startedAt: string }> {
    const device = await registeredDevice(app);
    const crawlId = uuidV7();
    const startedAt = iso(clock.now());
    const res = await push(device, [
      { id: uuidV7(), type: 'set-name', happenedAt: startedAt, name: 'Ana' },
      { id: uuidV7(), type: 'start-crawl', happenedAt: startedAt, crawlId },
    ]);
    expect(res.body.results.map((r: { status: string }) => r.status)).toEqual([
      'accepted',
      'accepted',
    ]);
    return { ...device, crawlId, startedAt };
  }

  /** Makes the device a member who is not an admin (joining is a later slice). */
  async function addMember(crawlId: string, device: SignedIn): Promise<void> {
    await ds.query(
      'INSERT INTO crawl_members (crawl_id, person_id, is_admin, joined_at) VALUES ($1, $2, false, $3)',
      [crawlId, device.personId, clock.now()],
    );
  }

  async function crawlRow(
    crawlId: string,
  ): Promise<{ name: string | null; lets_in: string; invite_code: string | null }> {
    const rows: { name: string | null; lets_in: string; invite_code: string | null }[] =
      await ds.query('SELECT name, lets_in, invite_code FROM crawls WHERE id = $1', [crawlId]);
    return rows[0]!;
  }

  const crawlFeed = (crawlId: string): Promise<Change[]> =>
    ds.query('SELECT kind, record_id, record FROM crawl_changes WHERE crawl_id = $1 ORDER BY seq', [
      crawlId,
    ]);

  const personFeed = (personId: string): Promise<Change[]> =>
    ds.query(
      'SELECT kind, record_id, record FROM person_changes WHERE person_id = $1 ORDER BY seq',
      [personId],
    );

  it('an admin names the crawl: the crawl record in the crawl’s feed, and in no person’s', async () => {
    const admin = await adminWithCrawl();
    const { crawlId, startedAt } = admin;
    const member = await registeredDevice(app);
    await addMember(crawlId, member);
    const feedBefore = await crawlFeed(crawlId);
    const adminFeedBefore = await personFeed(admin.personId);
    const memberFeedBefore = await personFeed(member.personId);

    const res = await settings(admin, crawlId, { name: '  Stag night ' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({});
    expect(crawlSettingsResponseSchema.parse(res.body)).toEqual(res.body);

    expect((await crawlRow(crawlId)).name).toBe('Stag night');
    expect(await crawlFeed(crawlId)).toEqual([
      ...feedBefore,
      {
        kind: 'crawl',
        record_id: crawlId,
        record: { id: crawlId, name: 'Stag night', startedAt, endedAt: null },
      },
    ]);
    expect(await personFeed(admin.personId)).toEqual(adminFeedBefore);
    expect(await personFeed(member.personId)).toEqual(memberFeedBefore);
  });

  it('null takes the name away again, and a name of 40 characters fits', async () => {
    const admin = await adminWithCrawl();
    const { crawlId } = admin;
    const long = '🍺'.repeat(40);
    expect((await settings(admin, crawlId, { name: long })).status).toBe(200);
    expect((await crawlRow(crawlId)).name).toBe(long);
    expect((await settings(admin, crawlId, { name: null })).status).toBe(200);
    expect((await crawlRow(crawlId)).name).toBeNull();
    expect((await crawlFeed(crawlId)).slice(-2).map((c) => c.record!.name)).toEqual([long, null]);
  });

  it('an admin changes who lets people in: the crawl-details record, with the code and the starter’s name now', async () => {
    const admin = await adminWithCrawl();
    const { crawlId } = admin;
    const { invite_code: inviteCode } = await crawlRow(crawlId);
    // The starter's name changed since the start: the record written now has the new one.
    const renamed = await push(admin, [
      { id: uuidV7(), type: 'set-name', happenedAt: iso(clock.now()), name: 'Ana B' },
    ]);
    expect(renamed.body.results[0].status).toBe('accepted');
    const feedBefore = await crawlFeed(crawlId);
    const personBefore = await personFeed(admin.personId);

    const res = await settings(admin, crawlId, { letsIn: 'members' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({});
    expect(await crawlRow(crawlId)).toMatchObject({ lets_in: 'members', invite_code: inviteCode });
    expect(await crawlFeed(crawlId)).toEqual([
      ...feedBefore,
      {
        kind: 'crawl-details',
        record_id: crawlId,
        record: { crawlId, inviteCode, letsIn: 'members', startedByName: 'Ana B' },
      },
    ]);
    expect(await personFeed(admin.personId)).toEqual(personBefore);

    expect((await settings(admin, crawlId, { letsIn: 'admins' })).status).toBe(200);
    expect((await crawlRow(crawlId)).lets_in).toBe('admins');
  });

  it('both at once write both records', async () => {
    const admin = await adminWithCrawl();
    const { crawlId } = admin;
    const before = (await crawlFeed(crawlId)).length;
    const res = await settings(admin, crawlId, { name: 'Stag night', letsIn: 'members' });
    expect(res.status).toBe(200);
    expect((await crawlFeed(crawlId)).slice(before).map((c) => c.kind)).toEqual([
      'crawl',
      'crawl-details',
    ]);
    expect(await crawlRow(crawlId)).toMatchObject({ name: 'Stag night', lets_in: 'members' });
  });

  it('a call that changes nothing writes nothing, so it is safe to send twice', async () => {
    const admin = await adminWithCrawl();
    const { crawlId } = admin;
    const body = { name: 'Stag night', letsIn: 'members' };
    expect((await settings(admin, crawlId, body)).status).toBe(200);
    const feed = await crawlFeed(crawlId);

    for (const again of [body, {}, { name: ' Stag night' }, { letsIn: 'members' }]) {
      const res = await settings(admin, crawlId, again);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({});
    }
    expect(await crawlFeed(crawlId)).toEqual(feed);
  });

  it('a second admin may change the settings too', async () => {
    const admin = await adminWithCrawl();
    const second = await registeredDevice(app);
    await addMember(admin.crawlId, second);
    await ds.query('UPDATE crawl_members SET is_admin = true WHERE person_id = $1', [
      second.personId,
    ]);
    expect((await settings(second, admin.crawlId, { letsIn: 'members' })).status).toBe(200);
    expect((await crawlRow(admin.crawlId)).lets_in).toBe('members');
  });

  it('a member who is not an admin gets 403 not_admin and changes nothing', async () => {
    const admin = await adminWithCrawl();
    const member = await registeredDevice(app);
    await addMember(admin.crawlId, member);
    const feed = await crawlFeed(admin.crawlId);

    const res = await settings(member, admin.crawlId, { name: 'Mine now', letsIn: 'members' });
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ statusCode: 403, code: 'not_admin' });
    expect(await crawlRow(admin.crawlId)).toMatchObject({ name: null, lets_in: 'admins' });
    expect(await crawlFeed(admin.crawlId)).toEqual(feed);
  });

  it('someone who is not in the crawl learns nothing: a crawl that is on, one that has ended and one that never was answer alike', async () => {
    const admin = await adminWithCrawl();
    const other = await adminWithCrawl();
    expect((await end(other, other.crawlId)).status).toBe(200);
    const stranger = await registeredDevice(app);
    const body = { name: 'Mine now', letsIn: 'members' };

    const on = await settings(stranger, admin.crawlId, body);
    const ended = await settings(stranger, other.crawlId, body);
    const never = await settings(stranger, uuidV7(), body);
    const noUuid = await settings(stranger, 'not-a-crawl', body);
    for (const res of [on, ended, never, noUuid]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual(never.body);
    }
    expect(never.body).toMatchObject({ statusCode: 404, code: 'crawl_not_found' });
    expect(await crawlRow(admin.crawlId)).toMatchObject({ name: null, lets_in: 'admins' });
  });

  // The call needs no person but the caller today. Slice 3 adds everyone with a waiting request
  // when `letsIn` changes: this keeps a stranger's call from locking them.
  it('a stranger’s call does not wait for a member’s lock', async () => {
    const admin = await adminWithCrawl();
    const stranger = await registeredDevice(app);
    const adminRow = await holdTransaction(ds);
    held.push(adminRow);
    await adminRow.lockPerson(admin.personId);
    const calling = sent(settings(stranger, admin.crawlId, { letsIn: 'members' }));
    expect(await settlesWithin(calling, 2000)).toBe(true);
    expect((await calling).status).toBe(404);
  });

  it('the end writes the details with the starter’s name as it is then', async () => {
    const admin = await adminWithCrawl();
    const renamed = await push(admin, [
      { id: uuidV7(), type: 'set-name', happenedAt: iso(clock.now()), name: 'Ana B' },
    ]);
    expect(renamed.body.results[0].status).toBe('accepted');
    expect((await settings(admin, admin.crawlId, { letsIn: 'members' })).status).toBe(200);
    expect((await end(admin, admin.crawlId)).status).toBe(200);
    expect((await crawlFeed(admin.crawlId)).at(-1)).toEqual({
      kind: 'crawl-details',
      record_id: admin.crawlId,
      record: {
        crawlId: admin.crawlId,
        inviteCode: null,
        letsIn: 'members',
        startedByName: 'Ana B',
      },
    });
  });

  it('two admins, settings and End, both waiting for the crawl: one after the other, and no deadlock', async () => {
    const admin = await adminWithCrawl();
    const { crawlId } = admin;
    // End locks the persons in ascending ID. It must hold the starter's row while it waits for
    // the other admin's, or the test shows nothing: the other admin's ID is the higher one.
    let second = await registeredDevice(app);
    while (second.personId < admin.personId) second = await registeredDevice(app);
    await addMember(crawlId, second);
    await ds.query('UPDATE crawl_members SET is_admin = true WHERE person_id = $1', [
      second.personId,
    ]);
    const before = (await crawlFeed(crawlId)).length;
    const crawlRowLock = await holdTransaction(ds);
    held.push(crawlRowLock);
    await crawlRowLock.lockCrawl(crawlId);

    // The settings call holds its caller's row; End waits for that row, or for the crawl's.
    const changing = sent(settings(second, crawlId, { name: 'Stag night' }));
    await waitForWaiting(ds, /crawls/);
    const ending = sent(end(admin, crawlId));
    await waitForWaiting(ds, /persons|crawls/, 2);
    await crawlRowLock.release();

    expect((await changing).status).toBe(200);
    expect((await ending).status).toBe(200);
    const feed = (await crawlFeed(crawlId)).slice(before);
    expect(feed.map((c) => [c.kind, c.record!.name ?? null, c.record!.endedAt ?? null])).toEqual([
      ['crawl', 'Stag night', null],
      ['crawl', 'Stag night', iso(clock.now())],
      ['crawl-details', null, null],
    ]);
    expect(warnings.filter((one) => one.includes('deadlock'))).toEqual([]);
  });

  it('an admin of a crawl that has ended gets 409 crawl_ended, and a plain member of it 403', async () => {
    const admin = await adminWithCrawl();
    const member = await registeredDevice(app);
    await addMember(admin.crawlId, member);
    expect((await end(admin, admin.crawlId)).status).toBe(200);
    const feed = await crawlFeed(admin.crawlId);

    const res = await settings(admin, admin.crawlId, { name: 'Too late' });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ statusCode: 409, code: 'crawl_ended' });
    expect((await settings(member, admin.crawlId, { name: 'Too late' })).status).toBe(403);
    expect((await crawlRow(admin.crawlId)).name).toBeNull();
    expect(await crawlFeed(admin.crawlId)).toEqual(feed);
  });

  it.each([
    ['an empty name', { name: '' }],
    ['a name of spaces', { name: '   ' }],
    ['a name of 41 characters', { name: 'x'.repeat(41) }],
    ['a name that is a number', { name: 7 }],
    ['another answer to who lets people in', { letsIn: 'everyone' }],
    ['an unknown key', { name: 'Stag night', inviteCode: 'AAAAAA' }],
    ['an end through the settings', { endedAt: null }],
  ])('%s is 400 invalid_request', async (_name, body) => {
    const admin = await adminWithCrawl();
    const res = await settings(admin, admin.crawlId, body);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ statusCode: 400, code: 'invalid_request' });
    expect(await crawlRow(admin.crawlId)).toMatchObject({ name: null, lets_in: 'admins' });
  });

  it('without a token it is 401 token_missing', async () => {
    const res = await request(app.getHttpServer())
      .post(`/crawls/${uuidV7()}/settings`)
      .send({ name: 'Stag night' });
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ statusCode: 401, code: 'token_missing' });
  });

  it('every member reads the settings through the pull, and someone outside gets nothing of them', async () => {
    const admin = await adminWithCrawl();
    const { crawlId } = admin;
    const member = await registeredDevice(app);
    await addMember(crawlId, member);
    const stranger = await registeredDevice(app);
    expect((await settings(admin, crawlId, { name: 'Stag night', letsIn: 'members' })).status).toBe(
      200,
    );
    const { invite_code: inviteCode } = await crawlRow(crawlId);

    for (const reader of [admin, member]) {
      const entry = (await pull(reader, crawlId)).crawls[0]!;
      if (entry.status !== 'ok') throw new Error('a member must get the crawl’s feed');
      const details = entry.changes.filter((c) => 'kind' in c && c.kind === 'crawl-details');
      expect(details.at(-1)).toMatchObject({
        id: crawlId,
        record: { crawlId, inviteCode, letsIn: 'members', startedByName: 'Ana' },
      });
      const crawl = entry.changes.filter((c) => 'kind' in c && c.kind === 'crawl').at(-1);
      expect(crawl).toMatchObject({ record: { name: 'Stag night' } });
    }

    const outside = await pull(stranger, crawlId);
    expect(outside.crawls).toEqual([{ crawlId, status: 'unavailable' }]);
    const text = JSON.stringify(outside);
    expect(text).not.toContain(inviteCode!);
    expect(text).not.toContain('Stag night');
    expect(text).not.toContain('crawl-details');
  });

  it('the call waits for the crawl’s lock, and loses no deadlock', async () => {
    const admin = await adminWithCrawl();
    const crawlRowLock = await holdTransaction(ds);
    held.push(crawlRowLock);
    await crawlRowLock.lockCrawl(admin.crawlId);

    const changing = sent(settings(admin, admin.crawlId, { letsIn: 'members' }));
    await waitForWaiting(ds, /crawls/);
    expect((await crawlRow(admin.crawlId)).lets_in).toBe('admins');
    await crawlRowLock.release();

    expect((await changing).status).toBe(200);
    expect((await crawlRow(admin.crawlId)).lets_in).toBe('members');
    expect(warnings.filter((one) => one.includes('deadlock'))).toEqual([]);
  });

  it('settings and End at the same moment, ten times: both are answered, and nothing is written after the end', async () => {
    for (let round = 0; round < 10; round++) {
      const admin = await adminWithCrawl();
      const { crawlId } = admin;
      const [changed, ended] = await Promise.all([
        sent(settings(admin, crawlId, { name: `Round ${round}`, letsIn: 'members' })),
        sent(end(admin, crawlId)),
      ]);
      expect(ended.status).toBe(200);
      expect([200, 409]).toContain(changed.status);
      const feed = await crawlFeed(crawlId);
      expect(feed.at(-1)).toMatchObject({ kind: 'crawl-details', record: { inviteCode: null } });
      expect(feed.at(-2)).toMatchObject({ kind: 'crawl' });
      expect(feed.at(-2)!.record!.endedAt).not.toBeNull();
      // The settings call either came first, and the end's records carry what it left, or it came
      // after the end and changed nothing.
      const row = await crawlRow(crawlId);
      const first = changed.status === 200;
      expect(row).toEqual({
        name: first ? `Round ${round}` : null,
        lets_in: first ? 'members' : 'admins',
        invite_code: null,
      });
      expect(feed.at(-2)!.record!.name).toBe(row.name);
      expect(feed.at(-1)!.record!.letsIn).toBe(row.lets_in);
      expect(feed).toHaveLength(first ? 7 : 5);
    }
    expect(warnings.filter((one) => one.includes('deadlock'))).toEqual([]);
  }, 30_000);
});
