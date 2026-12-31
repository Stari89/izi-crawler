import { pushResponseSchema } from '@izi-crawler/shared';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import { type TestDevice, registeredDevice, uuidV7 } from './support/device.js';

type SignedIn = TestDevice & { token: string };
type TestAction = Record<string, unknown> & { id: string };

describe('POST /sync/push', () => {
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

  const setName = (name: unknown, extra: Record<string, unknown> = {}): TestAction => ({
    id: uuidV7(),
    type: 'set-name',
    happenedAt: iso(clock.now()),
    name,
    ...extra,
  });

  async function person(
    id: string,
  ): Promise<{ name: string | null; name_changed_at: Date | null }> {
    const rows: { name: string | null; name_changed_at: Date | null }[] = await ds.query(
      'SELECT name, name_changed_at FROM persons WHERE id = $1',
      [id],
    );
    return rows[0]!;
  }

  /** The profile changes in the person's feed, registration's first one included. */
  async function profileChanges(id: string): Promise<{ name: string | null }[]> {
    const rows: { record: { name: string | null } }[] = await ds.query(
      `SELECT record FROM person_changes WHERE person_id = $1 AND kind = 'profile' ORDER BY seq`,
      [id],
    );
    return rows.map((r) => r.record);
  }

  const accepted = (action: TestAction) => ({ id: action.id, status: 'accepted' });
  const refused = (action: TestAction, code: string, reason: string) => ({
    id: action.id,
    status: 'refused',
    code,
    reason,
  });

  it('set-name sets the name and writes a profile change', async () => {
    const device = await registeredDevice(app);
    const action = setName('Ana');
    const res = await push(device, [action]);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ results: [accepted(action)] });
    const row = await person(device.personId);
    expect(row.name).toBe('Ana');
    expect(row.name_changed_at).toEqual(clock.now());
    const changes: { record_id: string; record: unknown }[] = await ds.query(
      `SELECT record_id, record FROM person_changes WHERE person_id = $1 ORDER BY seq`,
      [device.personId],
    );
    expect(changes.at(-1)).toEqual({
      record_id: device.personId,
      record: { personId: device.personId, name: 'Ana' },
    });
    const stored: { person_id: string; type: string; status: string }[] = await ds.query(
      'SELECT person_id, type, status FROM processed_actions WHERE action_id = $1',
      [action.id],
    );
    expect(stored).toEqual([{ person_id: device.personId, type: 'set-name', status: 'accepted' }]);
  });

  it('the answer parses with pushResponseSchema', async () => {
    const device = await registeredDevice(app);
    const res = await push(device, [setName('Ana'), setName('x'.repeat(41))]);
    expect(res.status).toBe(200);
    expect(pushResponseSchema.safeParse(res.body).success).toBe(true);
  });

  it('a name is trimmed', async () => {
    const device = await registeredDevice(app);
    const res = await push(device, [setName('  Ana  ')]);
    expect(res.body.results[0].status).toBe('accepted');
    expect((await person(device.personId)).name).toBe('Ana');
  });

  it('a 41 character name is refused with name_length and the name is unchanged', async () => {
    const device = await registeredDevice(app);
    const action = setName('x'.repeat(41));
    const res = await push(device, [action]);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      results: [refused(action, 'name_length', 'A name is 1 to 40 characters')],
    });
    expect(await person(device.personId)).toEqual({ name: null, name_changed_at: null });
    expect(await profileChanges(device.personId)).toHaveLength(1);
  });

  it('a repeated action is accepted again and changes nothing', async () => {
    const device = await registeredDevice(app);
    const action = setName('Ana');
    const first = await push(device, [action]);
    clock.advance(60);
    const second = await push(device, [action]);
    expect(first.body).toEqual({ results: [accepted(action)] });
    expect(second.body).toEqual({ results: [accepted(action)] });
    expect(await profileChanges(device.personId)).toEqual([
      { personId: device.personId, name: null },
      { personId: device.personId, name: 'Ana' },
    ]);
  });

  it('a repeated refused action is refused again with the same answer', async () => {
    const device = await registeredDevice(app);
    const action = setName('x'.repeat(41));
    await push(device, [action]);
    const again = await push(device, [action]);
    expect(again.body).toEqual({
      results: [refused(action, 'name_length', 'A name is 1 to 40 characters')],
    });
  });

  it('the same action ID twice in one batch has one effect', async () => {
    const device = await registeredDevice(app);
    const action = setName('Ana');
    const res = await push(device, [action, action]);
    expect(res.body).toEqual({ results: [accepted(action), accepted(action)] });
    expect(await profileChanges(device.personId)).toHaveLength(2);
  });

  it('the same batch sent twice at the same moment has one effect', async () => {
    const device = await registeredDevice(app);
    const action = setName('Ana');
    const results = await Promise.all([push(device, [action]), push(device, [action])]);
    for (const res of results) {
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ results: [accepted(action)] });
    }
    expect(await profileChanges(device.personId)).toHaveLength(2);
  });

  it('an older set-name arriving after a newer one is accepted and the newer name stays', async () => {
    const device = await registeredDevice(app);
    const newer = setName('Newer');
    const older = setName('Older', {
      happenedAt: iso(new Date(clock.now().getTime() - minutes(60))),
    });
    expect((await push(device, [newer])).body).toEqual({ results: [accepted(newer)] });
    expect((await push(device, [older])).body).toEqual({ results: [accepted(older)] });
    expect((await person(device.personId)).name).toBe('Newer');
    expect((await profileChanges(device.personId)).map((c) => c.name)).toEqual([null, 'Newer']);
  });

  it('a wrong device clock is corrected', async () => {
    const device = await registeredDevice(app);
    const serverNow = clock.now().getTime();
    const deviceNow = serverNow + minutes(180);
    const action = setName('Ana', { happenedAt: iso(new Date(deviceNow - minutes(10))) });
    const res = await push(device, [action], new Date(deviceNow));
    expect(res.body).toEqual({ results: [accepted(action)] });
    const changedAt = (await person(device.personId)).name_changed_at!.getTime();
    expect(Math.abs(changedAt - (serverNow - minutes(10)))).toBeLessThanOrEqual(1000);
  });

  it('an action depending on a refused one is refused with depends_on_refused', async () => {
    const device = await registeredDevice(app);
    const startCrawl = () => ({
      id: uuidV7(),
      type: 'start-crawl',
      happenedAt: iso(clock.now()),
      crawlId: uuidV7(),
    });
    const first = startCrawl();
    const second = startCrawl();
    const after = setName('Ana', { dependsOn: [second.id] });
    const res = await push(device, [first, second, after]);
    expect(res.body).toEqual({
      results: [
        accepted(first),
        refused(second, 'already_in_crawl', 'You are already in a crawl'),
        refused(after, 'depends_on_refused', 'Something this depended on was not sent'),
      ],
    });
    expect((await person(device.personId)).name).toBeNull();
  });

  it('an action depending on an accepted one in an earlier batch is handled', async () => {
    const device = await registeredDevice(app);
    const first = setName('Ana');
    await push(device, [first]);
    clock.advance(1);
    const second = setName('Bea', { dependsOn: [first.id] });
    expect((await push(device, [second])).body).toEqual({ results: [accepted(second)] });
    expect((await person(device.personId)).name).toBe('Bea');
  });

  it('an action depending on an unknown action is refused', async () => {
    const device = await registeredDevice(app);
    const action = setName('Ana', { dependsOn: [uuidV7()] });
    const res = await push(device, [action]);
    expect(res.body).toEqual({
      results: [refused(action, 'depends_on_refused', 'Something this depended on was not sent')],
    });
    expect((await person(device.personId)).name).toBeNull();
  });

  it('an unreadable payload in the middle refuses that action only', async () => {
    const device = await registeredDevice(app);
    const first = setName('Ana');
    const middle = setName(42);
    const third = setName('Bea', { happenedAt: iso(new Date(clock.now().getTime() + 1)) });
    clock.advance(1);
    const res = await push(device, [first, middle, third]);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      results: [
        accepted(first),
        refused(middle, 'invalid_action', 'This could not be read'),
        accepted(third),
      ],
    });
    expect((await profileChanges(device.personId)).map((c) => c.name)).toEqual([
      null,
      'Ana',
      'Bea',
    ]);
  });

  it('an unknown type is refused with invalid_action', async () => {
    const device = await registeredDevice(app);
    const action = { id: uuidV7(), type: 'fly-to-the-moon', happenedAt: iso(clock.now()) };
    const res = await push(device, [action]);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      results: [refused(action, 'invalid_action', 'This could not be read')],
    });
  });

  it('an action with a key it does not have is refused with invalid_action, the others are handled', async () => {
    const device = await registeredDevice(app);
    const extra = setName('Ana', { nickname: 'A' });
    const crawlWithName = {
      id: uuidV7(),
      type: 'start-crawl',
      happenedAt: iso(clock.now()),
      crawlId: uuidV7(),
      name: 'Friday',
    };
    const fine = setName('Bea');
    const res = await push(device, [extra, crawlWithName, fine]);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      results: [
        refused(extra, 'invalid_action', 'This could not be read'),
        refused(crawlWithName, 'invalid_action', 'This could not be read'),
        accepted(fine),
      ],
    });
    expect((await person(device.personId)).name).toBe('Bea');
    const crawls: unknown[] = await ds.query('SELECT 1 FROM crawls WHERE id = $1', [
      crawlWithName.crawlId,
    ]);
    expect(crawls).toEqual([]);
  });

  it('10 dependsOn is read, 11 is 400 invalid_request', async () => {
    const device = await registeredDevice(app);
    const first = setName('Ana');
    expect((await push(device, [first])).body).toEqual({ results: [accepted(first)] });
    const ten = setName('Bea', { dependsOn: Array.from({ length: 10 }, () => first.id) });
    expect((await push(device, [ten])).body).toEqual({ results: [accepted(ten)] });
    const eleven = setName('Cid', { dependsOn: Array.from({ length: 11 }, () => first.id) });
    const res = await push(device, [eleven]);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ statusCode: 400, code: 'invalid_request' });
    expect((await person(device.personId)).name).toBe('Bea');
    // Among fine actions it is the whole batch that is not read: nothing of it is handled.
    const fine = setName('Dan');
    const mixed = await push(device, [fine, eleven]);
    expect(mixed.status).toBe(400);
    expect(mixed.body).toMatchObject({ statusCode: 400, code: 'invalid_request' });
    expect((await person(device.personId)).name).toBe('Bea');
    // An extra key and a dependsOn together: still refused for the key.
    const both = setName('Eva', { dependsOn: [first.id], nickname: 'E' });
    expect((await push(device, [both])).body).toEqual({
      results: [refused(both, 'invalid_action', 'This could not be read')],
    });
  });

  it('51 actions is 400', async () => {
    const device = await registeredDevice(app);
    const res = await push(
      device,
      Array.from({ length: 51 }, () => setName('Ana')),
    );
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ statusCode: 400, code: 'invalid_request' });
  });

  it('a batch without sentAt is 400', async () => {
    const device = await registeredDevice(app);
    const res = await request(app.getHttpServer())
      .post('/sync/push')
      .set('Authorization', `Bearer ${device.token}`)
      .send({ actions: [setName('Ana')] });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ statusCode: 400, code: 'invalid_request' });
  });

  it('an action without a readable envelope is 400', async () => {
    const device = await registeredDevice(app);
    const res = await push(device, [{ type: 'set-name', name: 'Ana' }]);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ statusCode: 400, code: 'invalid_request' });
  });

  it('a push without a token is 401 token_missing', async () => {
    const res = await request(app.getHttpServer())
      .post('/sync/push')
      .send({ sentAt: iso(clock.now()), actions: [] });
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ statusCode: 401, code: 'token_missing' });
  });

  it('an action ID first used by another person is refused and changes nothing of theirs', async () => {
    const a = await registeredDevice(app);
    const b = await registeredDevice(app);
    const action = setName('Ana');
    expect((await push(a, [action])).body).toEqual({ results: [accepted(action)] });
    const aBefore = await person(a.personId);

    const stolen = { ...action, name: 'Bea', happenedAt: iso(new Date(clock.now().getTime() + 1)) };
    clock.advance(1);
    const res = await push(b, [stolen]);
    expect(res.body).toEqual({
      results: [refused(stolen, 'invalid_action', 'This could not be read')],
    });
    expect(await person(a.personId)).toEqual(aBefore);
    expect(await person(b.personId)).toEqual({ name: null, name_changed_at: null });
    const stored: { person_id: string; status: string }[] = await ds.query(
      'SELECT person_id, status FROM processed_actions WHERE action_id = $1',
      [action.id],
    );
    expect(stored).toEqual([{ person_id: a.personId, status: 'accepted' }]);
    expect(await profileChanges(b.personId)).toHaveLength(1);
  });

  it('of two set-name actions that get the same time, the later one in the batch wins', async () => {
    const device = await registeredDevice(app);
    const ahead = (seconds: number) => new Date(clock.now().getTime() + seconds * 1000);
    const first = setName('First', { happenedAt: iso(ahead(3)) });
    const second = setName('Second', { happenedAt: iso(ahead(4)) });
    const res = await push(device, [first, second], ahead(5));
    expect(res.body).toEqual({ results: [accepted(first), accepted(second)] });
    expect((await person(device.personId)).name).toBe('Second');
    expect((await profileChanges(device.personId)).at(-1)?.name).toBe('Second');
  });

  it('a name with a lone surrogate is refused with invalid_action and the others are handled', async () => {
    const device = await registeredDevice(app);
    const first = setName('Ana');
    const middle = setName(`Ana${String.fromCharCode(0xd83d)}`);
    const third = setName('Bea', { happenedAt: iso(new Date(clock.now().getTime() + 1)) });
    clock.advance(1);
    const res = await push(device, [first, middle, third]);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      results: [
        accepted(first),
        refused(middle, 'invalid_action', 'This could not be read'),
        accepted(third),
      ],
    });
    expect((await person(device.personId)).name).toBe('Bea');
  });

  it('a name with a NUL character is refused with invalid_action', async () => {
    const device = await registeredDevice(app);
    const action = setName(`Ana${String.fromCharCode(0)}`);
    const res = await push(device, [action]);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      results: [refused(action, 'invalid_action', 'This could not be read')],
    });
  });

  it('a name of 40 emoji is accepted and stored', async () => {
    const device = await registeredDevice(app);
    const name = String.fromCodePoint(0x1f37a).repeat(40);
    const action = setName(name);
    const res = await push(device, [action]);
    expect(res.body).toEqual({ results: [accepted(action)] });
    expect((await person(device.personId)).name).toBe(name);
  });

  it('a NUL character in an action type is 400', async () => {
    const device = await registeredDevice(app);
    const action = { ...setName('Ana'), type: `set-name${String.fromCharCode(0)}` };
    const res = await push(device, [action]);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ statusCode: 400, code: 'invalid_request' });
  });
});
