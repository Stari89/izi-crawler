import { randomUUID } from 'node:crypto';
import { type PullResponse, pullResponseSchema } from '@izi-crawler/shared';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import { type TestDevice, registeredDevice, uuidV7 } from './support/device.js';

type SignedIn = TestDevice & { token: string };
type Person = SignedIn & {
  name: string;
  crawlId: string;
  startedAt: string;
  inviteCode: string;
};
type PullBody = { person: { after: number }; crawls: { crawlId: string; after: number }[] };

describe('POST /sync/pull', () => {
  let app: INestApplication;
  let ds: DataSource;
  let clock: FakeClock;
  let a: Person;
  let b: Person;

  beforeAll(async () => {
    ({ app, ds, clock } = await bootTestApp());
  });
  afterAll(async () => {
    await app.close();
    restoreDbName();
  });
  beforeEach(async () => {
    await ds.query('TRUNCATE persons, crawls CASCADE');
    a = await personWithCrawl('Ana');
    b = await personWithCrawl('Borut');
  });

  const iso = (date: Date) => date.toISOString();

  const send = (device: SignedIn | null, body: unknown) => {
    const req = request(app.getHttpServer()).post('/sync/pull');
    return (device ? req.set('Authorization', `Bearer ${device.token}`) : req).send(body as object);
  };

  /**
   * Pulls and checks the answer is 200 and parses with pullResponseSchema strictly: the schema
   * strips unknown keys, so a parse equal to the body has none.
   */
  async function pull(device: SignedIn, body: PullBody): Promise<PullResponse> {
    const res = await send(device, body);
    expect(res.status).toBe(200);
    expect(pullResponseSchema.parse(res.body)).toEqual(res.body);
    return res.body as PullResponse;
  }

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

  /** A registered person who set a name and started a crawl, through the real routes. */
  async function personWithCrawl(name: string): Promise<Person> {
    const device = await registeredDevice(app);
    await push(device, { type: 'set-name', name });
    const crawlId = uuidV7();
    const startedAt = iso(clock.now());
    await push(device, { type: 'start-crawl', crawlId });
    const [row]: { invite_code: string }[] = await ds.query(
      'SELECT invite_code FROM crawls WHERE id = $1',
      [crawlId],
    );
    return { ...device, name, crawlId, startedAt, inviteCode: row!.invite_code };
  }

  /** Runs FeedService's append in a transaction, with the app's own FeedService. */
  async function append(
    personId: string,
    changes: { kind: string; id: string; record: object | null }[],
  ): Promise<void> {
    // The app's module graph, loaded fresh by bootTestApp: the same class the app registered.
    const { FeedService } = await import('../src/feeds/feed.service.js');
    const feeds = app.get(FeedService);
    await ds.transaction(async (tx) => {
      for (const change of changes) await feeds.appendToPerson(tx, personId, change);
    });
  }

  const crawlRecord = (p: Person, endedAt: string | null = null) => ({
    id: p.crawlId,
    name: null,
    startedAt: p.startedAt,
    endedAt,
  });

  /** The crawl's details as the start wrote them; `inviteCode` null for a crawl that has ended. */
  const detailsRecord = (p: Person, inviteCode: string | null = p.inviteCode) => ({
    crawlId: p.crawlId,
    inviteCode,
    letsIn: 'admins',
    startedByName: p.name,
  });

  /** None of B's person ID, crawl ID or name anywhere in the answer. */
  function expectNothingOfB(answer: PullResponse): void {
    const text = JSON.stringify(answer);
    expect(text).not.toContain(b.personId);
    expect(text).not.toContain(b.crawlId);
    expect(text).not.toContain(b.name);
  }

  it("a pull from 0 returns A's profile and A's crawl, and nothing of B's", async () => {
    const answer = await pull(a, {
      person: { after: 0 },
      crawls: [{ crawlId: a.crawlId, after: 0 }],
    });
    expect(answer).toEqual({
      person: {
        changes: [
          { seq: 1, kind: 'profile', id: a.personId, record: { personId: a.personId, name: null } },
          {
            seq: 2,
            kind: 'profile',
            id: a.personId,
            record: { personId: a.personId, name: 'Ana' },
          },
          {
            seq: 3,
            kind: 'crawl',
            id: a.crawlId,
            record: { ...crawlRecord(a), leftAt: null },
          },
        ],
        position: 3,
        more: false,
      },
      crawls: [
        {
          crawlId: a.crawlId,
          status: 'ok',
          changes: [
            { seq: 1, kind: 'crawl', id: a.crawlId, record: crawlRecord(a) },
            {
              seq: 2,
              kind: 'member',
              id: a.personId,
              record: {
                crawlId: a.crawlId,
                personId: a.personId,
                name: 'Ana',
                isAdmin: true,
                joinedAt: a.startedAt,
              },
            },
            { seq: 3, kind: 'crawl-details', id: a.crawlId, record: detailsRecord(a) },
          ],
          position: 3,
          more: false,
        },
      ],
    });
    expectNothingOfB(answer);
  });

  it('a pull after a position returns exactly what changed after it', async () => {
    const first = await pull(a, {
      person: { after: 0 },
      crawls: [{ crawlId: a.crawlId, after: 0 }],
    });
    const crawlPosition = (answer: PullResponse) => {
      const entry = answer.crawls[0]!;
      if (entry.status !== 'ok') throw new Error('expected an ok entry');
      return entry.position;
    };

    clock.advance(600);
    const ended = await request(app.getHttpServer())
      .post(`/crawls/${a.crawlId}/end`)
      .set('Authorization', `Bearer ${a.token}`);
    expect(ended.status).toBe(200);
    const record = crawlRecord(a, iso(clock.now()));

    const second = await pull(a, {
      person: { after: first.person.position },
      crawls: [{ crawlId: a.crawlId, after: crawlPosition(first) }],
    });
    expect(second).toEqual({
      person: {
        changes: [{ seq: 4, kind: 'crawl', id: a.crawlId, record: { ...record, leftAt: null } }],
        position: 4,
        more: false,
      },
      crawls: [
        {
          crawlId: a.crawlId,
          status: 'ok',
          changes: [
            { seq: 4, kind: 'crawl', id: a.crawlId, record },
            { seq: 5, kind: 'crawl-details', id: a.crawlId, record: detailsRecord(a, null) },
          ],
          position: 5,
          more: false,
        },
      ],
    });

    // A pull with nothing new returns no changes and the same positions.
    const third = await pull(a, {
      person: { after: second.person.position },
      crawls: [{ crawlId: a.crawlId, after: crawlPosition(second) }],
    });
    expect(third).toEqual({
      person: { changes: [], position: 4, more: false },
      crawls: [{ crawlId: a.crawlId, status: 'ok', changes: [], position: 5, more: false }],
    });
  });

  it("A asking for B's crawl gets unavailable and no changes", async () => {
    const unknown = uuidV7();
    const answer = await pull(a, {
      person: { after: 0 },
      crawls: [
        { crawlId: b.crawlId, after: 0 },
        { crawlId: unknown, after: 0 },
      ],
    });
    // The two cases look the same.
    expect(answer.crawls).toEqual([
      { crawlId: b.crawlId, status: 'unavailable' },
      { crawlId: unknown, status: 'unavailable' },
    ]);
    expect(JSON.stringify(answer.person)).not.toContain(b.personId);
    expect(JSON.stringify(answer.person)).not.toContain(b.name);
  });

  it("entries come in the request's order, and a crawl asked twice is answered twice", async () => {
    const unknown = uuidV7();
    const answer = await pull(a, {
      person: { after: 0 },
      crawls: [
        { crawlId: unknown, after: 0 },
        { crawlId: a.crawlId, after: 1 },
        { crawlId: a.crawlId, after: 0 },
      ],
    });
    expect(answer.crawls.map((c) => [c.crawlId, c.status])).toEqual([
      [unknown, 'unavailable'],
      [a.crawlId, 'ok'],
      [a.crawlId, 'ok'],
    ]);
    const seqs = answer.crawls.map((c) => (c.status === 'ok' ? c.changes.map((x) => x.seq) : []));
    expect(seqs).toEqual([[], [2, 3], [1, 2, 3]]);
  });

  it('a position past the end returns the feed from the start', async () => {
    const answer = await pull(a, {
      person: { after: 999999 },
      crawls: [{ crawlId: a.crawlId, after: 999999 }],
    });
    expect(answer.person.changes.map((c) => c.seq)).toEqual([1, 2, 3]);
    expect(answer.person.position).toBe(3);
    const entry = answer.crawls[0]!;
    expect(entry.status === 'ok' && entry.changes.map((c) => c.seq)).toEqual([1, 2, 3]);
  });

  it('more than 200 changes come in pages', async () => {
    await append(
      a.personId,
      Array.from({ length: 250 }, (_, i) => ({
        kind: 'profile',
        id: a.personId,
        record: { personId: a.personId, name: `Ana ${i}` },
      })),
    );
    const first = await pull(a, { person: { after: 0 }, crawls: [] });
    expect(first.person.changes).toHaveLength(200);
    expect(first.person.changes[0]!.seq).toBe(1);
    expect(first.person.changes.at(-1)!.seq).toBe(200);
    expect(first.person).toMatchObject({ position: 200, more: true });

    const rest = await pull(a, { person: { after: first.person.position }, crawls: [] });
    expect(rest.person.changes.map((c) => c.seq)).toEqual(
      Array.from({ length: 53 }, (_, i) => 201 + i),
    );
    expect(rest.person).toMatchObject({ position: 253, more: false });
  });

  it('a gone change is sent as gone', async () => {
    await append(a.personId, [{ kind: 'profile', id: a.personId, record: null }]);
    const answer = await pull(a, { person: { after: 3 }, crawls: [] });
    expect(answer.person.changes).toEqual([
      { seq: 4, kind: 'profile', id: a.personId, gone: true },
    ]);
    expect(answer.person.changes[0]).not.toHaveProperty('record');
  });

  it('every answer parses with pullResponseSchema', async () => {
    await append(a.personId, [{ kind: 'crawl', id: a.crawlId, record: null }]);
    const answer = await pull(a, {
      person: { after: 0 },
      crawls: [
        { crawlId: a.crawlId, after: 0 },
        { crawlId: b.crawlId, after: 0 },
      ],
    });
    // `pull` parsed it strictly; check it held every kind of entry and change.
    expect(answer.person.changes.map((c) => ('gone' in c ? 'gone' : c.kind))).toEqual([
      'profile',
      'profile',
      'crawl',
      'gone',
    ]);
    expect(answer.crawls.map((c) => c.status)).toEqual(['ok', 'unavailable']);
  });

  it('101 crawls is 400', async () => {
    const crawls = Array.from({ length: 101 }, () => ({ crawlId: uuidV7(), after: 0 }));
    const res = await send(a, { person: { after: 0 }, crawls });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ statusCode: 400, code: 'invalid_request' });

    const hundred = await send(a, { person: { after: 0 }, crawls: crawls.slice(1) });
    expect(hundred.status).toBe(200);
  });

  it('a crawl ID that is not a version 7 UUID is 400', async () => {
    const res = await send(a, {
      person: { after: 0 },
      crawls: [{ crawlId: randomUUID(), after: 0 }],
    });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'invalid_request' });
  });

  it('a pull without a token is 401 token_missing', async () => {
    const res = await send(null, { person: { after: 0 }, crawls: [] });
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ statusCode: 401, code: 'token_missing' });
  });
});
