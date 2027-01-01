import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import { type TestDevice, register, registeredDevice, signIn, uuidV7 } from './support/device.js';

type SignedIn = TestDevice & { token: string };
type Counts = Record<string, number>;

describe('DELETE /me', () => {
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

  const deleteMe = (device: SignedIn) =>
    request(app.getHttpServer()).delete('/me').set('Authorization', `Bearer ${device.token}`);

  const pull = (device: SignedIn, crawls: { crawlId: string; after: number }[] = []) =>
    request(app.getHttpServer())
      .post('/sync/pull')
      .set('Authorization', `Bearer ${device.token}`)
      .send({ person: { after: 0 }, crawls });

  const challenge = (device: TestDevice) =>
    request(app.getHttpServer()).post('/auth/challenge').send({ deviceId: device.deviceId });

  async function push(device: SignedIn, action: Record<string, unknown>): Promise<void> {
    const res = await request(app.getHttpServer())
      .post('/sync/push')
      .set('Authorization', `Bearer ${device.token}`)
      .send({
        sentAt: iso(clock.now()),
        actions: [{ id: uuidV7(), happenedAt: iso(clock.now()), ...action }],
      });
    expect(res.body.results[0].status).toBe('accepted');
  }

  /** A registered person with a name and a crawl of their own, started through the real routes. */
  async function personWithCrawl(name: string): Promise<SignedIn & { crawlId: string }> {
    const device = await registeredDevice(app);
    await push(device, { type: 'set-name', name });
    const crawlId = uuidV7();
    await push(device, { type: 'start-crawl', crawlId });
    return { ...device, crawlId };
  }

  async function count(sql: string, id: string): Promise<number> {
    const rows: { n: string }[] = await ds.query(`SELECT count(*) AS n FROM ${sql}`, [id]);
    return Number(rows[0]!.n);
  }

  /** The rows that belong to the person and to their device, table by table. */
  async function personRows(device: TestDevice): Promise<Counts> {
    return {
      persons: await count('persons WHERE id = $1', device.personId),
      devices: await count('devices WHERE person_id = $1', device.personId),
      auth_challenges: await count('auth_challenges WHERE device_id = $1', device.deviceId),
      crawl_members: await count('crawl_members WHERE person_id = $1', device.personId),
      processed_actions: await count('processed_actions WHERE person_id = $1', device.personId),
      person_changes: await count('person_changes WHERE person_id = $1', device.personId),
    };
  }

  async function crawlRows(crawlId: string): Promise<Counts> {
    return {
      crawls: await count('crawls WHERE id = $1', crawlId),
      crawl_members: await count('crawl_members WHERE crawl_id = $1', crawlId),
      crawl_changes: await count('crawl_changes WHERE crawl_id = $1', crawlId),
    };
  }

  it("deleting removes the person, the device, the challenges, the memberships, the processed actions and the person's feed", async () => {
    const device = await personWithCrawl('Ana');
    expect((await challenge(device)).status).toBe(200);
    for (const [table, n] of Object.entries(await personRows(device))) {
      expect({ table, present: n > 0 }).toEqual({ table, present: true });
    }

    const res = await deleteMe(device);
    expect(res.status).toBe(204);
    expect(res.text).toBe('');

    expect(await personRows(device)).toEqual({
      persons: 0,
      devices: 0,
      auth_challenges: 0,
      crawl_members: 0,
      processed_actions: 0,
      person_changes: 0,
    });
  });

  it('a crawl left with no member is deleted, with its feed', async () => {
    const device = await personWithCrawl('Ana');
    expect((await crawlRows(device.crawlId)).crawl_changes).toBeGreaterThan(0);

    expect((await deleteMe(device)).status).toBe(204);

    expect(await crawlRows(device.crawlId)).toEqual({
      crawls: 0,
      crawl_members: 0,
      crawl_changes: 0,
    });
  });

  it('a crawl with another member stays, loses the membership, gets a member gone change and a new admin', async () => {
    const leaving = await personWithCrawl('Ana');
    const staying = await registeredDevice(app);
    const { crawlId } = leaving;
    await ds.query(
      'INSERT INTO crawl_members (crawl_id, person_id, is_admin, joined_at) VALUES ($1, $2, false, $3)',
      [crawlId, staying.personId, clock.now()],
    );

    expect(await ds.query('SELECT started_by FROM crawls WHERE id = $1', [crawlId])).toEqual([
      { started_by: leaving.personId },
    ]);

    expect((await deleteMe(leaving)).status).toBe(204);

    expect(await count('crawls WHERE id = $1', crawlId)).toBe(1);
    // The crawl no longer says who started it, and keeps its invite code.
    const [row]: { started_by: string | null; invite_code: string }[] = await ds.query(
      'SELECT started_by, invite_code FROM crawls WHERE id = $1',
      [crawlId],
    );
    expect(row!.started_by).toBeNull();
    const looked = await request(app.getHttpServer())
      .post('/invites/lookup')
      .set('Authorization', `Bearer ${staying.token}`)
      .send({ code: row!.invite_code });
    expect(looked.status).toBe(200);
    expect(looked.body.crawl).toMatchObject({ startedByName: null, memberCount: 1 });
    expect(
      await ds.query('SELECT person_id FROM crawl_members WHERE crawl_id = $1', [crawlId]),
    ).toEqual([{ person_id: staying.personId }]);
    const feed: { seq: string; kind: string; record_id: string; record: unknown }[] =
      await ds.query(
        'SELECT seq, kind, record_id, record FROM crawl_changes WHERE crawl_id = $1 ORDER BY seq',
        [crawlId],
      );
    const gone = feed.at(-3)!;
    expect(gone).toMatchObject({ kind: 'member', record_id: leaving.personId, record: null });
    // The person was the only admin: the role passes to the member who remains.
    const admin = {
      crawlId,
      personId: staying.personId,
      name: null,
      isAdmin: true,
      joinedAt: iso(clock.now()),
    };
    expect(feed.at(-2)).toMatchObject({
      kind: 'member',
      record_id: staying.personId,
      record: admin,
    });
    expect(
      await ds.query('SELECT is_admin FROM crawl_members WHERE crawl_id = $1', [crawlId]),
    ).toEqual([{ is_admin: true }]);
    // The crawl is on and the person started it: its details no longer carry their name.
    const details = {
      crawlId,
      inviteCode: row!.invite_code,
      letsIn: 'admins',
      startedByName: null,
    };
    expect(feed.at(-1)).toMatchObject({
      kind: 'crawl-details',
      record_id: crawlId,
      record: details,
    });

    const seq = Number(gone.seq);
    const res = await pull(staying, [{ crawlId, after: seq - 1 }]);
    expect(res.status).toBe(200);
    expect(res.body.crawls).toEqual([
      {
        crawlId,
        status: 'ok',
        changes: [
          { seq, kind: 'member', id: leaving.personId, gone: true },
          { seq: seq + 1, kind: 'member', id: staying.personId, record: admin },
          { seq: seq + 2, kind: 'crawl-details', id: crawlId, record: details },
        ],
        position: seq + 2,
        more: false,
      },
    ]);
  });

  it('a crawl the person started and is no longer in: it stays, says no starter, and gets no member gone change', async () => {
    const leaving = await personWithCrawl('Ana');
    const staying = await registeredDevice(app);
    const { crawlId } = leaving;
    // Leaving is a later slice: the membership is moved by hand.
    await ds.query(
      'INSERT INTO crawl_members (crawl_id, person_id, is_admin, joined_at) VALUES ($1, $2, true, $3)',
      [crawlId, staying.personId, clock.now()],
    );
    await ds.query('DELETE FROM crawl_members WHERE crawl_id = $1 AND person_id = $2', [
      crawlId,
      leaving.personId,
    ]);
    const before = await count('crawl_changes WHERE crawl_id = $1', crawlId);

    expect((await deleteMe(leaving)).status).toBe(204);

    expect(await ds.query('SELECT started_by FROM crawls WHERE id = $1', [crawlId])).toEqual([
      { started_by: null },
    ]);
    expect(await count('crawl_members WHERE crawl_id = $1', crawlId)).toBe(1);
    const added: { kind: string; record: { startedByName: string | null } }[] = await ds.query(
      'SELECT kind, record FROM crawl_changes WHERE crawl_id = $1 AND seq > $2 ORDER BY seq',
      [crawlId, before],
    );
    expect(added).toMatchObject([{ kind: 'crawl-details', record: { startedByName: null } }]);
  });

  it('an ended crawl the person started loses the starter’s name too, and still gets an admin', async () => {
    const leaving = await personWithCrawl('Ana');
    const staying = await registeredDevice(app);
    const { crawlId } = leaving;
    await ds.query(
      'INSERT INTO crawl_members (crawl_id, person_id, is_admin, joined_at) VALUES ($1, $2, false, $3)',
      [crawlId, staying.personId, clock.now()],
    );
    const ended = await request(app.getHttpServer())
      .post(`/crawls/${crawlId}/end`)
      .set('Authorization', `Bearer ${leaving.token}`);
    expect(ended.status).toBe(200);
    const before = await count('crawl_changes WHERE crawl_id = $1', crawlId);

    expect((await deleteMe(leaving)).status).toBe(204);
    expect(await ds.query('SELECT started_by FROM crawls WHERE id = $1', [crawlId])).toEqual([
      { started_by: null },
    ]);
    const added: { kind: string; record_id: string; record: unknown }[] = await ds.query(
      'SELECT kind, record_id, record FROM crawl_changes WHERE crawl_id = $1 AND seq > $2 ORDER BY seq',
      [crawlId, before],
    );
    expect(added).toMatchObject([
      { kind: 'member', record_id: leaving.personId, record: null },
      { kind: 'member', record_id: staying.personId, record: { isAdmin: true } },
      { kind: 'crawl-details', record_id: crawlId, record: { startedByName: null } },
    ]);
  });

  it("the deleted person's token is 401 on the next call", async () => {
    const device = await personWithCrawl('Ana');
    expect((await deleteMe(device)).status).toBe(204);
    const res = await pull(device);
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ statusCode: 401, code: 'token_invalid' });
  });

  it('a challenge for the deleted device is 404 device_unknown', async () => {
    const device = await registeredDevice(app);
    expect((await deleteMe(device)).status).toBe(204);
    const res = await challenge(device);
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ statusCode: 404, code: 'device_unknown' });
  });

  it('the same device ID and key can register again', async () => {
    const device = await personWithCrawl('Ana');
    expect((await deleteMe(device)).status).toBe(204);
    const res = await register(app, device);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ deviceId: device.deviceId, personId: device.personId });
    const token = await signIn(app, device);
    expect((await pull({ ...device, token })).status).toBe(200);
  });

  it('deleting does not touch another person', async () => {
    const leaving = await personWithCrawl('Ana');
    const other = await personWithCrawl('Borut');
    expect((await challenge(other)).status).toBe(200);
    const before = { ...(await personRows(other)), ...(await crawlRows(other.crawlId)) };

    expect((await deleteMe(leaving)).status).toBe(204);

    expect({ ...(await personRows(other)), ...(await crawlRows(other.crawlId)) }).toEqual(before);
    expect((await pull(other, [{ crawlId: other.crawlId, after: 0 }])).status).toBe(200);
  });

  it('deleting twice at the same moment is 204 and 204 or 204 and 401', async () => {
    const device = await personWithCrawl('Ana');
    const answers = await Promise.all([deleteMe(device), deleteMe(device)]);
    const statuses = answers.map((r) => r.status).sort();
    expect([
      [204, 204],
      [204, 401],
    ]).toContainEqual(statuses);
    expect(await personRows(device)).toEqual({
      persons: 0,
      devices: 0,
      auth_challenges: 0,
      crawl_members: 0,
      processed_actions: 0,
      person_changes: 0,
    });
  });

  it('delete without a token is 401 token_missing', async () => {
    const res = await request(app.getHttpServer()).delete('/me');
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ statusCode: 401, code: 'token_missing' });
  });

  describe('a person deleted after the guard let the request in', () => {
    const gone = () => ({ personId: uuidV7(), deviceId: uuidV7() });

    it('push is 401 token_invalid and changes nothing', async () => {
      const { SyncService } = await import('../src/sync/sync.service.js');
      const sync = app.get(SyncService);
      const identity = gone();
      const push = sync.push(identity, {
        sentAt: iso(clock.now()),
        actions: [{ id: uuidV7(), type: 'set-name', happenedAt: iso(clock.now()), name: 'Ana' }],
      });
      await expect(push).rejects.toMatchObject({
        status: 401,
        response: { statusCode: 401, code: 'token_invalid' },
      });
      expect(await count('processed_actions WHERE person_id = $1', identity.personId)).toBe(0);
    });

    it('pull is 401 token_invalid', async () => {
      const { SyncService } = await import('../src/sync/sync.service.js');
      const sync = app.get(SyncService);
      await expect(sync.pull(gone(), { person: { after: 0 }, crawls: [] })).rejects.toMatchObject({
        status: 401,
        response: { statusCode: 401, code: 'token_invalid' },
      });
    });

    it('a challenge for a device deleted while it is being made is 404 device_unknown', async () => {
      const device = await registeredDevice(app);
      // Delete the device in a transaction left open: the challenge still sees the device, and
      // its insert waits on the device row until the delete commits, then fails its foreign key.
      const deleting = ds.createQueryRunner();
      await deleting.connect();
      try {
        await deleting.startTransaction();
        await deleting.query('DELETE FROM devices WHERE id = $1', [device.deviceId]);
        const answer = challenge(device).then((res) => res);
        await waitForABlockedQuery();
        await deleting.commitTransaction();
        const res = await answer;
        expect(res.status).toBe(404);
        expect(res.body).toMatchObject({ statusCode: 404, code: 'device_unknown' });
      } finally {
        if (deleting.isTransactionActive) await deleting.rollbackTransaction();
        await deleting.release();
      }
    });
  });

  /** Waits until some query in the database is waiting for a lock. */
  async function waitForABlockedQuery(): Promise<void> {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const rows: { n: string }[] = await ds.query(
        'SELECT count(*) AS n FROM pg_locks WHERE NOT granted',
      );
      if (Number(rows[0]!.n) > 0) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('No query started waiting for a lock');
  }
});
