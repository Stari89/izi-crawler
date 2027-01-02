import { type CrawlFeedResult, type PullResponse, pullResponseSchema } from '@izi-crawler/shared';
import type { INestApplication } from '@nestjs/common';
import request, { type Response } from 'supertest';
import type { DataSource } from 'typeorm';
import type { FakeClock } from './app.js';
import { type TestDevice, registeredDevice, uuidV7 } from './device.js';

export type SignedIn = TestDevice & { token: string };
export type Admin = SignedIn & { crawlId: string; code: string };
type PersonPage = PullResponse['person'];
export type Change = {
  seq: string;
  kind: string;
  record_id: string;
  record: Record<string, unknown> | null;
};

export type CheckInRow = {
  id: string;
  place_id: string;
  person_id: string | null;
  person_name: string | null;
  happened_at: Date;
  after_id: string | null;
  received_at: Date;
};
export type PlaceRow = {
  id: string;
  name: string;
  lat: number | null;
  lng: number | null;
  accuracy_m: number | null;
  source: string;
  source_id: string | null;
  created_by: string | null;
  created_at: Date;
  same_as: string | null;
  same_as_check_in_id: string | null;
};

/** The calls and the reads that the tests of joining share. All go through the real routes. */
export function joining(ctx: () => { app: INestApplication; ds: DataSource; clock: FakeClock }) {
  const http = () => request(ctx().app.getHttpServer());
  const as = (device: SignedIn, req: request.Test) =>
    req.set('Authorization', `Bearer ${device.token}`);
  const now = () => ctx().clock.now().toISOString();

  const push = (device: SignedIn, actions: Record<string, unknown>[]) =>
    as(device, http().post('/sync/push')).send({
      sentAt: now(),
      actions: actions.map((action) => ({ id: uuidV7(), happenedAt: now(), ...action })),
    });

  async function accepted(res: Response): Promise<void> {
    if (res.status !== 200) throw new Error(`push: ${res.status} ${JSON.stringify(res.body)}`);
    for (const one of res.body.results as { status: string }[]) {
      if (one.status !== 'accepted') throw new Error(`push: ${JSON.stringify(res.body)}`);
    }
  }

  /** A registered person; with a name when one is given. */
  async function person(name?: string): Promise<SignedIn> {
    const device = await registeredDevice(ctx().app);
    if (name) await accepted(await push(device, [{ type: 'set-name', name }]));
    return device;
  }

  /** A named person who started a crawl, with the crawl's invite code. */
  async function adminWithCrawl(name = 'Ana'): Promise<Admin> {
    const device = await person(name);
    const crawlId = uuidV7();
    await accepted(await push(device, [{ type: 'start-crawl', crawlId }]));
    const [row]: { invite_code: string }[] = await ctx().ds.query(
      'SELECT invite_code FROM crawls WHERE id = $1',
      [crawlId],
    );
    return { ...device, crawlId, code: row!.invite_code };
  }

  const ask = (device: SignedIn, code: string, requestId: string = uuidV7()) =>
    as(device, http().post('/join-requests')).send({ requestId, code });
  const cancel = (device: SignedIn, requestId: string) =>
    as(device, http().delete(`/join-requests/${requestId}`));
  const answer = (device: SignedIn, crawlId: string, requestId: string, what: string) =>
    as(device, http().post(`/crawls/${crawlId}/join-requests/${requestId}/answer`)).send({
      answer: what,
    });
  const settings = (device: SignedIn, crawlId: string, body: object) =>
    as(device, http().post(`/crawls/${crawlId}/settings`)).send(body);
  const end = (device: SignedIn, crawlId: string) =>
    as(device, http().post(`/crawls/${crawlId}/end`));
  const deleteMe = (device: SignedIn) => as(device, http().delete('/me'));
  const leave = (device: SignedIn, crawlId: string) =>
    as(device, http().post(`/crawls/${crawlId}/leave`));
  const remove = (device: SignedIn, crawlId: string, personId: string) =>
    as(device, http().post(`/crawls/${crawlId}/members/${personId}/remove`));
  const makeAdmin = (device: SignedIn, crawlId: string, personId: string) =>
    as(device, http().post(`/crawls/${crawlId}/members/${personId}/make-admin`));
  const stepDown = (device: SignedIn, crawlId: string) =>
    as(device, http().post(`/crawls/${crawlId}/step-down`));

  const undo = (device: SignedIn, crawlId: string, checkInId: string) =>
    as(device, http().post(`/crawls/${crawlId}/check-ins/${checkInId}/undo`));
  /** "Change venue" of the stop that holds the check-in, to a new place or to the place given. */
  const changeVenue = (
    device: SignedIn,
    crawlId: string,
    checkInId: string,
    place: Record<string, unknown> = {},
  ) =>
    as(device, http().post(`/crawls/${crawlId}/check-ins/${checkInId}/change-venue`)).send({
      place: { id: uuidV7(), name: 'Pri Marici', lat: null, lng: null, accuracyM: null, ...place },
    });

  /** The admin removes the member. */
  async function removed(admin: SignedIn, crawlId: string, device: TestDevice): Promise<void> {
    const res = await remove(admin, crawlId, device.personId);
    if (res.status !== 200) throw new Error(`remove: ${res.status} ${JSON.stringify(res.body)}`);
  }

  /** One pull, checked against the wire schema: the person's feed and one crawl's. */
  async function pull(
    device: SignedIn,
    crawlId: string,
    after = 0,
    personAfter = 0,
  ): Promise<{ person: PersonPage; crawl: CrawlFeedResult; text: string }> {
    const res = await as(device, http().post('/sync/pull')).send({
      person: { after: personAfter },
      crawls: [{ crawlId, after }],
    });
    if (res.status !== 200) throw new Error(`pull: ${res.status} ${JSON.stringify(res.body)}`);
    const body = pullResponseSchema.parse(res.body);
    return { person: body.person, crawl: body.crawls[0]!, text: JSON.stringify(res.body) };
  }

  /** Asks, and answers with the request's ID. */
  async function asked(device: SignedIn, admin: Admin): Promise<string> {
    const requestId = uuidV7();
    const res = await ask(device, admin.code, requestId);
    if (res.status !== 200) throw new Error(`ask: ${res.status} ${JSON.stringify(res.body)}`);
    return requestId;
  }

  /** Asks and is let in by the admin. */
  async function letIn(admin: Admin, device: SignedIn): Promise<void> {
    const requestId = await asked(device, admin);
    const res = await answer(admin, admin.crawlId, requestId, 'let-in');
    if (res.status !== 200) throw new Error(`answer: ${res.status} ${JSON.stringify(res.body)}`);
  }

  const crawlFeed = (crawlId: string): Promise<Change[]> =>
    ctx().ds.query(
      'SELECT seq, kind, record_id, record FROM crawl_changes WHERE crawl_id = $1 ORDER BY seq',
      [crawlId],
    );
  const personFeed = (device: TestDevice): Promise<Change[]> =>
    ctx().ds.query(
      'SELECT seq, kind, record_id, record FROM person_changes WHERE person_id = $1 ORDER BY seq',
      [device.personId],
    );
  const requestRows = (crawlId: string): Promise<{ id: string; status: string }[]> =>
    ctx().ds.query(
      'SELECT id, status FROM join_requests WHERE crawl_id = $1 ORDER BY asked_at, id',
      [crawlId],
    );
  const members = (crawlId: string): Promise<{ person_id: string; is_admin: boolean }[]> =>
    ctx().ds.query(
      'SELECT person_id, is_admin FROM crawl_members WHERE crawl_id = $1 ORDER BY joined_at, person_id',
      [crawlId],
    );

  /**
   * A check-in action at a new place, or at the place given. Its time is the clock's now unless
   * `happenedAt` is among `more`.
   */
  const checkInAction = (
    crawlId: string,
    place: Record<string, unknown> = {},
    more: Record<string, unknown> = {},
  ) => ({
    id: uuidV7(),
    type: 'check-in',
    happenedAt: now(),
    crawlId,
    checkInId: uuidV7(),
    place: { id: uuidV7(), name: 'Pri Mari', lat: null, lng: null, accuracyM: null, ...place },
    after: null,
    ...more,
  });
  /** Pushes one check-in, which must be accepted; answers with the action that was sent. */
  async function checkedIn(
    device: SignedIn,
    crawlId: string,
    place: Record<string, unknown> = {},
    more: Record<string, unknown> = {},
  ) {
    const action = checkInAction(crawlId, place, more);
    await accepted(await push(device, [action]));
    return action;
  }
  const checkInRows = (crawlId: string): Promise<CheckInRow[]> =>
    ctx().ds.query(
      `SELECT id, place_id, person_id, person_name, happened_at, after_id, received_at
       FROM check_ins WHERE crawl_id = $1 ORDER BY happened_at, id`,
      [crawlId],
    );
  const placeRows = (crawlId: string): Promise<PlaceRow[]> =>
    ctx().ds.query(
      `SELECT id, name, lat, lng, accuracy_m, source, source_id, created_by, created_at,
              same_as, same_as_check_in_id
       FROM crawl_places WHERE crawl_id = $1 ORDER BY created_at, id`,
      [crawlId],
    );

  /** The check-ins that were undone: their rows stay, marked. */
  const undoneRows = (crawlId: string): Promise<{ id: string; undone_at: Date }[]> =>
    ctx().ds.query(
      `SELECT id, undone_at FROM check_ins
       WHERE crawl_id = $1 AND undone_at IS NOT NULL ORDER BY undone_at, id`,
      [crawlId],
    );
  /**
   * The crawl's stops, worked out here from the rows (no merge marks): each stop's place by its
   * name and the names on its check-ins, in the shared order. A stop is a run at one place by
   * the place's ID: two places with one name are two stops.
   */
  async function stops(crawlId: string): Promise<{ place: string; by: (string | null)[] }[]> {
    const rows: { place_id: string; place: string; name: string | null }[] = await ctx().ds.query(
      `SELECT k.place_id, p.name AS place, k.person_name AS name FROM check_ins k
         JOIN crawl_places p ON p.id = k.place_id
       WHERE k.crawl_id = $1 AND k.undone_at IS NULL ORDER BY k.happened_at, k.id`,
      [crawlId],
    );
    const found: { id: string; place: string; by: (string | null)[] }[] = [];
    for (const row of rows) {
      const last = found.at(-1);
      if (last && last.id === row.place_id) last.by.push(row.name);
      else found.push({ id: row.place_id, place: row.place, by: [row.name] });
    }
    return found.map(({ place, by }) => ({ place, by }));
  }

  /**
   * The calls on a check-in (undo, change venue) by someone who is not a member of the crawl now:
   * a stranger, someone who waits or was declined, someone who left or was removed. Each is the
   * 404 of a crawl that does not exist, word for word, whatever the check-in's ID is (one of the
   * crawl, one of another crawl, one nobody has, no ID at all) and whatever place is sent (a new
   * one, one the crawl has, one another crawl has), and nothing is written anywhere. So the
   * answer never says that a crawl, a check-in or a place exists.
   */
  async function expectCheckInCallsRefused(outsider: SignedIn, crawlId: string): Promise<void> {
    const written = () =>
      ctx().ds.query(
        `SELECT (SELECT count(*) FROM check_ins) AS check_ins,
                (SELECT count(*) FROM check_ins WHERE undone_at IS NOT NULL) AS undone,
                (SELECT count(*) FROM crawl_places) AS places,
                (SELECT count(*) FROM crawl_changes) AS changes,
                (SELECT count(*) FROM person_changes) AS person_changes,
                (SELECT sum(venue_change_records) FROM crawls) AS venue_records`,
      );
    const inUse: { check_in: string | null; place: string | null }[] = await ctx().ds.query(
      `SELECT (SELECT id FROM check_ins WHERE crawl_id = $1 AND undone_at IS NULL LIMIT 1)
                AS check_in,
              (SELECT id FROM crawl_places WHERE crawl_id = $1 LIMIT 1) AS place
       UNION ALL
       SELECT (SELECT id FROM check_ins WHERE crawl_id <> $1 LIMIT 1),
              (SELECT id FROM crawl_places WHERE crawl_id <> $1 LIMIT 1)
       UNION ALL
       SELECT (SELECT id FROM check_ins WHERE crawl_id = $1 AND undone_at IS NOT NULL LIMIT 1),
              NULL`,
      [crawlId],
    );
    const checkInIds = [uuidV7(), 'not-an-id'];
    const places: Record<string, unknown>[] = [{}];
    for (const { check_in, place } of inUse) {
      if (check_in) checkInIds.push(check_in);
      if (place) places.push({ id: place });
    }
    const before = await written();
    const answers = new Set<string>();
    for (const id of [crawlId, uuidV7(), 'not-an-id']) {
      for (const checkInId of checkInIds) {
        const sent = [await undo(outsider, id, checkInId)];
        for (const place of places) sent.push(await changeVenue(outsider, id, checkInId, place));
        for (const res of sent) {
          expect(res.status).toBe(404);
          expect(res.body).toEqual({
            statusCode: 404,
            code: 'crawl_not_found',
            message: 'No such crawl',
          });
          answers.add(JSON.stringify(res.body));
        }
      }
    }
    expect(answers.size).toBe(1);
    expect(await written()).toEqual(before);
  }

  /**
   * A check-in by someone who is not in the crawl: refused `not_in_crawl`, word for word as for
   * a crawl that does not exist, for a time now and for an earlier one, and nothing is written
   * anywhere: no place, no check-in, no change in any crawl's feed. With IDs that are in use too,
   * in that crawl and in another: whether they are in the crawl is settled before an ID is looked
   * at, so the answer never says that an ID exists. The calls on a check-in are closed to them
   * in the same way (`expectCheckInCallsRefused`).
   */
  async function expectCheckInRefused(outsider: SignedIn, crawlId: string): Promise<void> {
    const written = () =>
      ctx().ds.query(
        `SELECT (SELECT count(*) FROM check_ins) AS check_ins,
                (SELECT count(*) FROM crawl_places) AS places,
                (SELECT count(*) FROM crawl_changes) AS changes,
                (SELECT count(*) FROM person_changes) AS person_changes`,
      );
    // The crawl gets a check-in when it has none, by hand: the fixtures that end here have nobody
    // left who would make one, and without one no ID in use would be sent.
    await ctx().ds.query(
      `WITH place AS (
         INSERT INTO crawl_places (id, crawl_id, name, source, created_at)
         SELECT $2, c.id, 'By hand', 'user', $4 FROM crawls c
         WHERE c.id = $1 AND NOT EXISTS (SELECT 1 FROM check_ins k WHERE k.crawl_id = c.id)
         RETURNING id, crawl_id
       )
       INSERT INTO check_ins (id, crawl_id, place_id, happened_at, received_at)
       SELECT $3, crawl_id, id, $4, $4 FROM place`,
      [crawlId, uuidV7(), uuidV7(), ctx().clock.now()],
    );
    const inUse: { check_in: string | null; place: string | null }[] = await ctx().ds.query(
      `SELECT (SELECT id FROM check_ins WHERE crawl_id = $1 LIMIT 1) AS check_in,
              (SELECT id FROM crawl_places WHERE crawl_id = $1 LIMIT 1) AS place
       UNION ALL
       SELECT (SELECT id FROM check_ins WHERE crawl_id <> $1 LIMIT 1),
              (SELECT id FROM crawl_places WHERE crawl_id <> $1 LIMIT 1)`,
      [crawlId],
    );
    const ids: [Record<string, unknown>, Record<string, unknown>][] = [[{}, {}]];
    for (const { check_in, place } of inUse) {
      if (check_in) ids.push([{}, { checkInId: check_in, after: check_in }]);
      if (place) ids.push([{ id: place }, {}]);
    }
    const isThere: unknown[] = await ctx().ds.query('SELECT 1 FROM crawls WHERE id = $1', [
      crawlId,
    ]);
    if (isThere.length > 0) expect(ids.length).toBeGreaterThanOrEqual(3);
    const before = await written();
    const answers = new Set<string>();
    for (const id of [crawlId, uuidV7()]) {
      for (const [secondsAgo, [place, more]] of [0, 3600].flatMap((ago) =>
        ids.map((one) => [ago, one] as const),
      )) {
        const happenedAt = new Date(ctx().clock.now().getTime() - secondsAgo * 1000).toISOString();
        const action = checkInAction(id, place, { happenedAt, ...more });
        const res = await push(outsider, [action]);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({
          results: [
            {
              id: action.id,
              status: 'refused',
              code: 'not_in_crawl',
              reason: 'You are not in this crawl',
            },
          ],
        });
        answers.add(JSON.stringify({ ...res.body.results[0], id: null }));
      }
    }
    expect(answers.size).toBe(1);
    expect(await written()).toEqual(before);
    await expectCheckInCallsRefused(outsider, crawlId);
  }

  return {
    expectCheckInRefused,
    expectCheckInCallsRefused,
    undo,
    changeVenue,
    undoneRows,
    stops,
    checkInAction,
    checkedIn,
    checkInRows,
    placeRows,
    push,
    accepted,
    person,
    adminWithCrawl,
    ask,
    cancel,
    answer,
    settings,
    end,
    deleteMe,
    leave,
    remove,
    makeAdmin,
    stepDown,
    removed,
    pull,
    asked,
    letIn,
    crawlFeed,
    personFeed,
    requestRows,
    members,
  };
}

/**
 * A crawl's feed as "Delete my data" leaves what it held before: the same changes with the same
 * numbers, and the person's name gone from their `member` records and from the records of their
 * requests (told here by the name: the tests give every person a name of their own).
 */
export function withoutNameOf(feed: Change[], personId: string, name: string): Change[] {
  return feed.map((change) => {
    if (change.record === null) return change;
    if (change.kind === 'member' && change.record_id === personId) {
      return { ...change, record: { ...change.record, name: null } };
    }
    if (change.kind === 'join-request' && change.record.name === name) {
      return { ...change, record: { ...change.record, name: '' } };
    }
    return change;
  });
}

/** A feed's numbers are 1, 2, 3 with no gaps. */
export function expectGapless(feed: Change[]): void {
  expect(feed.map((change) => Number(change.seq))).toEqual(feed.map((_, i) => i + 1));
}
