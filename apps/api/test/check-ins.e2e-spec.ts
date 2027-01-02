import { CHECK_INS_MAX_PER_CRAWL, REFUSALS, checkInRecordSchema } from '@izi-crawler/shared';
import type { INestApplication } from '@nestjs/common';
import request, { type Response } from 'supertest';
import type { DataSource } from 'typeorm';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import { uuidV7 } from './support/device.js';
import { type Admin, type SignedIn, expectGapless, joining } from './support/joining.js';

/**
 * The `check-in` outbox action: who may check in, in which crawl and for what time; what it
 * writes (a place when it is new, the check-in, and both in the crawl's feed and nowhere else);
 * and what each refusal leaves behind, which is nothing.
 */
describe('checking in', () => {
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
  const ago = (seconds: number) => new Date(clock.now().getTime() - seconds * 1000);
  const later = (date: Date, seconds: number) => new Date(date.getTime() + seconds * 1000);

  type Action = { id: string } & Record<string, unknown>;
  const accepted = (action: Action) => ({ id: action.id, status: 'accepted' });
  const refused = (action: Action, code: keyof typeof REFUSALS) => ({
    id: action.id,
    status: 'refused',
    code,
    reason: REFUSALS[code],
  });
  /** The push's answer for the actions, which must be a 200. */
  function results(res: Response): unknown[] {
    if (res.status !== 200) throw new Error(`push: ${res.status} ${JSON.stringify(res.body)}`);
    return (res.body as { results: unknown[] }).results;
  }

  async function member(admin: Admin, name: string): Promise<SignedIn> {
    const device = await j.person(name);
    clock.advance(60);
    await j.letIn(admin, device);
    return device;
  }
  const crawlTimes = async (crawlId: string) =>
    (await ds.query('SELECT started_at, ended_at FROM crawls WHERE id = $1', [crawlId]))[0] as {
      started_at: Date;
      ended_at: Date | null;
    };
  const ok = (res: Response) => {
    if (res.status !== 200) throw new Error(`${res.status} ${JSON.stringify(res.body)}`);
  };
  /** Everything a check-in could have written to, to show that a refusal wrote nothing. */
  const everything = async (crawlId: string, ...devices: SignedIn[]) => ({
    feed: await j.crawlFeed(crawlId),
    persons: await Promise.all(devices.map((device) => j.personFeed(device))),
    checkIns: await ds.query('SELECT * FROM check_ins ORDER BY id'),
    places: await ds.query('SELECT * FROM crawl_places ORDER BY id'),
  });

  describe('a member', () => {
    it('checks in at a new place: the two rows, and a place and a check-in in the crawl’s feed only', async () => {
      const ana = await j.adminWithCrawl('Ana');
      const feedBefore = await j.crawlFeed(ana.crawlId);
      const anaBefore = await j.personFeed(ana);
      clock.advance(600);
      const happenedAt = ago(120);
      const after = uuidV7();
      const action = j.checkInAction(
        ana.crawlId,
        { name: 'Pri Mari', lat: 46.0511, lng: 14.5051, accuracyM: 12.5 },
        { happenedAt: iso(happenedAt), after },
      );
      const place = action.place as { id: string };

      const res = await j.push(ana, [action]);

      expect(results(res)).toEqual([accepted(action)]);
      expect(await j.placeRows(ana.crawlId)).toEqual([
        {
          id: place.id,
          name: 'Pri Mari',
          lat: 46.0511,
          lng: 14.5051,
          accuracy_m: 12.5,
          source: 'user',
          source_id: null,
          created_by: ana.personId,
          created_at: clock.now(),
          same_as: null,
          same_as_check_in_id: null,
        },
      ]);
      expect(await j.checkInRows(ana.crawlId)).toEqual([
        {
          id: action.checkInId,
          place_id: place.id,
          person_id: ana.personId,
          person_name: 'Ana',
          happened_at: happenedAt,
          after_id: after,
          received_at: clock.now(),
        },
      ]);
      const feed = await j.crawlFeed(ana.crawlId);
      expect(feed.slice(0, feedBefore.length)).toEqual(feedBefore);
      expect(feed.slice(feedBefore.length)).toEqual([
        {
          seq: String(feedBefore.length + 1),
          kind: 'place',
          record_id: place.id,
          record: {
            id: place.id,
            crawlId: ana.crawlId,
            name: 'Pri Mari',
            lat: 46.0511,
            lng: 14.5051,
            source: 'user',
            sourceId: null,
            sameAs: null,
            sameAsCheckInId: null,
          },
        },
        {
          seq: String(feedBefore.length + 2),
          kind: 'check-in',
          record_id: action.checkInId,
          record: {
            id: action.checkInId,
            crawlId: ana.crawlId,
            placeId: place.id,
            personId: ana.personId,
            name: 'Ana',
            happenedAt: iso(happenedAt),
          },
        },
      ]);
      // Nothing of it is in anybody's own feed.
      expect(await j.personFeed(ana)).toEqual(anaBefore);
    });

    it('the pull gives a member both records, and neither the accuracy nor what the device knew', async () => {
      const ana = await j.adminWithCrawl('Ana');
      const borut = await member(ana, 'Borut');
      const after = uuidV7();
      const before = (await j.crawlFeed(ana.crawlId)).length;
      const action = await j.checkedIn(
        ana,
        ana.crawlId,
        { lat: 46.0511, lng: 14.5051, accuracyM: 12.625 },
        { after },
      );

      const { crawl, text } = await j.pull(borut, ana.crawlId, before);

      if (crawl.status !== 'ok') throw new Error('The feed is not readable');
      expect(crawl.changes.map((change) => ('kind' in change ? change.kind : 'hidden'))).toEqual([
        'place',
        'check-in',
      ]);
      const sent = crawl.changes[1] as { record: unknown };
      expect(checkInRecordSchema.parse(sent.record)).toMatchObject({ id: action.checkInId });
      expect(text).not.toContain('12.625');
      expect(text).not.toContain('accuracy');
      expect(text).not.toContain(after);
      expect(text).not.toContain('createdBy');
    });

    it('checks in at a place the crawl has: its row is used and the copy that was sent ignored', async () => {
      const ana = await j.adminWithCrawl('Ana');
      const borut = await member(ana, 'Borut');
      const first = await j.checkedIn(ana, ana.crawlId, { name: 'Pri Mari', lat: 46, lng: 14 });
      const placeId = (first.place as { id: string }).id;
      const places = await j.placeRows(ana.crawlId);
      const before = (await j.crawlFeed(ana.crawlId)).length;
      clock.advance(300);

      const second = await j.checkedIn(borut, ana.crawlId, {
        id: placeId,
        name: 'Something else',
        lat: 1,
        lng: 2,
        accuracyM: 3,
      });

      expect(await j.placeRows(ana.crawlId)).toEqual(places);
      const appended = (await j.crawlFeed(ana.crawlId)).slice(before);
      expect(appended).toMatchObject([
        {
          kind: 'check-in',
          record_id: second.checkInId,
          record: { placeId, personId: borut.personId, name: 'Borut' },
        },
      ]);
      expect((await j.checkInRows(ana.crawlId)).map((row) => row.place_id)).toEqual([
        placeId,
        placeId,
      ]);
    });

    it('a place with no position, and a name with spaces around it', async () => {
      const ana = await j.adminWithCrawl();
      await j.checkedIn(ana, ana.crawlId, { name: '  Klet  ' });
      expect(await j.placeRows(ana.crawlId)).toMatchObject([
        { name: 'Klet', lat: null, lng: null, accuracy_m: null },
      ]);
      expect((await j.crawlFeed(ana.crawlId)).at(-2)).toMatchObject({
        kind: 'place',
        record: { name: 'Klet', lat: null, lng: null },
      });
    });

    it('a second check-in by one person at one place is not refused', async () => {
      const ana = await j.adminWithCrawl();
      const first = await j.checkedIn(ana, ana.crawlId);
      await j.checkedIn(ana, ana.crawlId, first.place as Record<string, unknown>);
      expect(await j.checkInRows(ana.crawlId)).toHaveLength(2);
    });

    it('the record keeps the name the person had then: a later name writes no check-in again', async () => {
      const ana = await j.adminWithCrawl('Ana');
      const action = await j.checkedIn(ana, ana.crawlId);
      const before = await j.crawlFeed(ana.crawlId);

      await j.accepted(await j.push(ana, [{ type: 'set-name', name: 'Anica' }]));

      const feed = await j.crawlFeed(ana.crawlId);
      expect(feed.slice(0, before.length)).toEqual(before);
      expect(feed.slice(before.length).map((change) => change.kind)).toEqual(['member']);
      expect(await j.checkInRows(ana.crawlId)).toMatchObject([
        { id: action.checkInId, person_name: 'Ana' },
      ]);
      // A check-in made from now on has the new name.
      await j.checkedIn(ana, ana.crawlId);
      expect((await j.crawlFeed(ana.crawlId)).at(-1)!.record).toMatchObject({ name: 'Anica' });
    });

    it('the same action sent twice is one check-in and one answer', async () => {
      const ana = await j.adminWithCrawl();
      const action = j.checkInAction(ana.crawlId);
      expect(results(await j.push(ana, [action]))).toEqual([accepted(action)]);
      const after = await everything(ana.crawlId, ana);

      expect(results(await j.push(ana, [action]))).toEqual([accepted(action)]);
      expect(results(await j.push(ana, [action, action]))).toEqual([
        accepted(action),
        accepted(action),
      ]);

      expect(await everything(ana.crawlId, ana)).toEqual(after);
      expect(after.checkIns).toHaveLength(1);
    });

    it('checks in to a crawl started in the same batch, and twice at the place the batch made', async () => {
      const ana = await j.person('Ana');
      const crawlId = uuidV7();
      const start = { id: uuidV7(), type: 'start-crawl', crawlId };
      const first = j.checkInAction(crawlId, {}, { dependsOn: [start.id] });
      const second = j.checkInAction(crawlId, first.place as Record<string, unknown>, {
        dependsOn: [start.id],
        after: first.checkInId,
      });

      const res = await j.push(ana, [start, first, second]);

      expect(results(res).map((one) => (one as { status: string }).status)).toEqual([
        'accepted',
        'accepted',
        'accepted',
      ]);
      const feed = await j.crawlFeed(crawlId);
      expect(feed.map((change) => change.kind)).toEqual([
        'crawl',
        'member',
        'crawl-details',
        'place',
        'check-in',
        'check-in',
      ]);
      expectGapless(feed);
    });

    it('a check-in that depends on a start that was refused is refused with it', async () => {
      const ana = await j.adminWithCrawl();
      const crawlId = uuidV7();
      const start = { id: uuidV7(), type: 'start-crawl', crawlId, happenedAt: iso(clock.now()) };
      const action = j.checkInAction(crawlId, {}, { dependsOn: [start.id] });
      const before = await everything(ana.crawlId, ana);

      const res = await j.push(ana, [start, action]);

      expect(results(res)).toEqual([
        refused(start, 'already_in_crawl'),
        refused(action, 'depends_on_refused'),
      ]);
      expect(await everything(ana.crawlId, ana)).toEqual(before);
    });

    it('IDs typed in capitals are the same rows, and the feed has one spelling of each', async () => {
      const ana = await j.adminWithCrawl();
      const first = await j.checkedIn(ana, ana.crawlId);
      const placeId = (first.place as { id: string }).id;
      const action = j.checkInAction(ana.crawlId.toUpperCase(), { id: placeId.toUpperCase() });
      action.checkInId = action.checkInId.toUpperCase();

      const res = await j.push(ana, [action]);

      expect(results(res)).toEqual([accepted(action)]);
      expect(await j.placeRows(ana.crawlId)).toHaveLength(1);
      expect((await j.crawlFeed(ana.crawlId)).at(-1)).toMatchObject({
        kind: 'check-in',
        record_id: action.checkInId.toLowerCase(),
        record: {
          id: action.checkInId.toLowerCase(),
          crawlId: ana.crawlId,
          placeId,
        },
      });
      const text = JSON.stringify(await j.crawlFeed(ana.crawlId));
      expect(text).not.toContain(action.checkInId);
      expect(text).not.toContain(placeId.toUpperCase());
      expect(text).not.toContain(ana.crawlId.toUpperCase());
    });

    it('a new place whose ID is typed in capitals is written in the row’s spelling', async () => {
      const ana = await j.adminWithCrawl();
      const placeId = uuidV7();
      const action = j.checkInAction(ana.crawlId, { id: placeId.toUpperCase() });

      expect(results(await j.push(ana, [action]))).toEqual([accepted(action)]);

      const feed = await j.crawlFeed(ana.crawlId);
      expect(feed.slice(-2)).toMatchObject([
        { kind: 'place', record_id: placeId, record: { id: placeId } },
        { kind: 'check-in', record: { placeId } },
      ]);
      expect(JSON.stringify(feed)).not.toContain(placeId.toUpperCase());
    });
  });

  describe('what is refused as unreadable', () => {
    it('a check-in ID that is in use, in this crawl or another, by anyone', async () => {
      const ana = await j.adminWithCrawl('Ana');
      const borut = await member(ana, 'Borut');
      const dora = await j.adminWithCrawl('Dora');
      const taken = await j.checkedIn(ana, ana.crawlId);
      const before = await everything(ana.crawlId, ana, borut, dora);

      for (const [device, crawlId] of [
        [ana, ana.crawlId],
        [borut, ana.crawlId],
        [dora, dora.crawlId],
      ] as const) {
        const action = j.checkInAction(crawlId, {}, { checkInId: taken.checkInId });
        expect(results(await j.push(device, [action]))).toEqual([
          refused(action, 'invalid_action'),
        ]);
      }

      // Not the new place that came with it either.
      expect(await everything(ana.crawlId, ana, borut, dora)).toEqual(before);
      expect(await j.crawlFeed(dora.crawlId)).toHaveLength(3);
    });

    it('a place ID that another crawl has', async () => {
      const ana = await j.adminWithCrawl('Ana');
      const dora = await j.adminWithCrawl('Dora');
      const theirs = await j.checkedIn(dora, dora.crawlId);
      const before = await everything(ana.crawlId, ana, dora);

      const action = j.checkInAction(ana.crawlId, theirs.place as Record<string, unknown>);
      expect(results(await j.push(ana, [action]))).toEqual([refused(action, 'invalid_action')]);

      expect(await everything(ana.crawlId, ana, dora)).toEqual(before);
    });

    it('a check-in that is not as the schema has it', async () => {
      const ana = await j.adminWithCrawl();
      const good = () => j.checkInAction(ana.crawlId);
      const place = good().place;
      const bad: Action[] = [
        { ...good(), note: 'x' },
        { ...good(), after: 'x' },
        { ...good(), checkInId: 'x' },
        { ...good(), place: { ...place, name: '' } },
        { ...good(), place: { ...place, name: 'a'.repeat(61) } },
        { ...good(), place: { ...place, lat: 46 } },
        { ...good(), place: { ...place, lat: 91, lng: 0 } },
        { ...good(), place: { ...place, accuracyM: 5 } },
        { ...good(), place: { ...place, source: 'osm' } },
        { ...good(), place: undefined },
        { ...good(), crawlId: 'not-a-crawl' },
        { ...good(), crawlId: 7 },
      ];
      const before = await everything(ana.crawlId, ana);

      const res = await j.push(ana, bad);

      expect(results(res)).toEqual(bad.map((action) => refused(action, 'invalid_action')));
      expect(await everything(ana.crawlId, ana)).toEqual(before);
    });
  });

  describe('who is not in the crawl', () => {
    it('a stranger, someone waiting, someone declined, someone removed and a crawl that is not there get one answer, and nothing is written', async () => {
      const ana = await j.adminWithCrawl('Ana');
      const stranger = await j.person('Stranger');
      const waiting = await j.person('Waiting');
      await j.asked(waiting, ana);
      const declined = await j.person('Declined');
      ok(await j.answer(ana, ana.crawlId, await j.asked(declined, ana), 'decline'));
      const removed = await member(ana, 'Removed');
      await j.removed(ana, ana.crawlId, removed);
      await j.checkedIn(ana, ana.crawlId);
      const all = [stranger, waiting, declined, removed];
      const before = await everything(ana.crawlId, ana, ...all);

      const answers: unknown[] = [];
      for (const device of all) {
        // Also for a time when the removed one was still a member.
        for (const at of [clock.now(), ago(30), ago(3600)]) {
          const action = j.checkInAction(ana.crawlId, {}, { happenedAt: iso(at) });
          const [result] = results(await j.push(device, [action])) as Record<string, unknown>[];
          expect(result).toEqual(refused(action, 'not_in_crawl'));
          answers.push({ ...result, id: null });
        }
      }
      const nowhere = j.checkInAction(uuidV7());
      const [none] = results(await j.push(stranger, [nowhere])) as Record<string, unknown>[];
      answers.push({ ...none, id: null });

      expect(new Set(answers.map((one) => JSON.stringify(one))).size).toBe(1);
      expect(await everything(ana.crawlId, ana, ...all)).toEqual(before);
    });

    it('the same answer when the crawl has ended and when it is full', async () => {
      const ana = await j.adminWithCrawl('Ana');
      const stranger = await j.person('Stranger');
      const removed = await member(ana, 'Removed');
      const made = await j.checkedIn(removed, ana.crawlId);
      await j.removed(ana, ana.crawlId, removed);
      await fill(ana.crawlId, (made.place as { id: string }).id);
      const inFull = [];
      for (const device of [stranger, removed]) {
        const action = j.checkInAction(ana.crawlId);
        inFull.push(...results(await j.push(device, [action])));
        expect(inFull.at(-1)).toEqual(refused(action, 'not_in_crawl'));
      }
      ok(await j.end(ana, ana.crawlId));
      for (const device of [stranger, removed]) {
        const action = j.checkInAction(ana.crawlId, {}, { happenedAt: iso(ago(7200)) });
        expect(results(await j.push(device, [action]))).toEqual([refused(action, 'not_in_crawl')]);
      }
    });

    it('a removed member’s check-in from before the removal is refused, and what they made earlier stays', async () => {
      const ana = await j.adminWithCrawl('Ana');
      const borut = await member(ana, 'Borut');
      const sentInTime = await j.checkedIn(borut, ana.crawlId);
      clock.advance(600);
      const unsentAt = ago(300);
      clock.advance(60);
      await j.removed(ana, ana.crawlId, borut);
      const before = await everything(ana.crawlId, ana, borut);

      const unsent = j.checkInAction(ana.crawlId, {}, { happenedAt: iso(unsentAt) });
      expect(results(await j.push(borut, [unsent]))).toEqual([refused(unsent, 'not_in_crawl')]);

      expect(await everything(ana.crawlId, ana, borut)).toEqual(before);
      expect(await j.checkInRows(ana.crawlId)).toMatchObject([
        { id: sentInTime.checkInId, person_id: borut.personId, person_name: 'Borut' },
      ]);
    });
  });

  /** Fills the crawl up to its cap with check-ins at one place, by hand. */
  async function fill(crawlId: string, placeId: string): Promise<void> {
    const have = (await j.checkInRows(crawlId)).length;
    await ds.query(
      `INSERT INTO check_ins (id, crawl_id, place_id, happened_at, received_at)
       SELECT gen_random_uuid(), $1, $2, $3, $3 FROM generate_series(1, $4)`,
      [crawlId, placeId, clock.now(), CHECK_INS_MAX_PER_CRAWL - have],
    );
  }

  describe('the cap', () => {
    it('a crawl takes 1000 check-ins, and the next is refused crawl_full and leaves nothing', async () => {
      const ana = await j.adminWithCrawl();
      const first = await j.checkedIn(ana, ana.crawlId);
      await fill(ana.crawlId, (first.place as { id: string }).id);
      await ds.query(
        'DELETE FROM check_ins WHERE id = (SELECT id FROM check_ins WHERE id <> $1 LIMIT 1)',
        [first.checkInId],
      );
      // One below the cap: the last one fits.
      await j.checkedIn(ana, ana.crawlId);
      const before = await j.crawlFeed(ana.crawlId);
      const places = await j.placeRows(ana.crawlId);

      const action = j.checkInAction(ana.crawlId);
      expect(results(await j.push(ana, [action]))).toEqual([refused(action, 'crawl_full')]);

      expect(await j.crawlFeed(ana.crawlId)).toEqual(before);
      expect(await j.placeRows(ana.crawlId)).toEqual(places);
      expect(await j.checkInRows(ana.crawlId)).toHaveLength(CHECK_INS_MAX_PER_CRAWL);
    });

    it('is each crawl’s own: a full crawl does not fill another', async () => {
      const ana = await j.adminWithCrawl('Ana');
      const dora = await j.adminWithCrawl('Dora');
      const first = await j.checkedIn(ana, ana.crawlId);
      await fill(ana.crawlId, (first.place as { id: string }).id);

      await j.checkedIn(dora, dora.crawlId);
      expect(await j.checkInRows(dora.crawlId)).toHaveLength(1);
    });

    it('is looked at after the IDs: an ID that is in use is answered as at any time, so asking costs a check-in', async () => {
      const ana = await j.adminWithCrawl('Ana');
      const dora = await j.adminWithCrawl('Dora');
      const theirs = await j.checkedIn(dora, dora.crawlId);
      const first = await j.checkedIn(ana, ana.crawlId);
      await fill(ana.crawlId, (first.place as { id: string }).id);

      const used = j.checkInAction(ana.crawlId, {}, { checkInId: first.checkInId });
      const foreign = j.checkInAction(ana.crawlId, theirs.place as Record<string, unknown>);
      expect(results(await j.push(ana, [used, foreign]))).toEqual([
        refused(used, 'invalid_action'),
        refused(foreign, 'invalid_action'),
      ]);
    });
  });

  describe('the time', () => {
    it('a check-in timed before the crawl’s start lands at the start', async () => {
      const ana = await j.adminWithCrawl();
      const { started_at } = await crawlTimes(ana.crawlId);
      clock.advance(600);

      const action = await j.checkedIn(ana, ana.crawlId, {}, { happenedAt: iso(ago(86_400)) });

      expect(await j.checkInRows(ana.crawlId)).toMatchObject([
        { id: action.checkInId, happened_at: started_at },
      ]);
      expect((await j.crawlFeed(ana.crawlId)).at(-1)!.record).toMatchObject({
        happenedAt: iso(started_at),
      });
    });

    it('a check-in timed after the server’s now lands at now', async () => {
      const ana = await j.adminWithCrawl();
      clock.advance(600);
      await j.checkedIn(ana, ana.crawlId, {}, { happenedAt: iso(later(clock.now(), 20)) });
      expect(await j.checkInRows(ana.crawlId)).toMatchObject([{ happened_at: clock.now() }]);
    });

    it('a device whose clock is ten minutes fast has its check-in put at the server’s time', async () => {
      const ana = await j.adminWithCrawl();
      clock.advance(300);
      const fast = (date: Date) => later(date, 600);
      const action = j.checkInAction(ana.crawlId, {}, { happenedAt: iso(fast(ago(120))) });

      const res = await as(ana).send({ sentAt: iso(fast(clock.now())), actions: [action] });

      expect(results(res)).toEqual([accepted(action)]);
      expect(await j.checkInRows(ana.crawlId)).toMatchObject([{ happened_at: ago(120) }]);
    });

    it('lands in the past: a check-in sent late is stored with the time it happened', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await member(ana, 'Borut');
      clock.advance(200);
      const early = ago(100);
      const onTime = await j.checkedIn(ana, ana.crawlId);
      clock.advance(400);

      const late = await j.checkedIn(borut, ana.crawlId, {}, { happenedAt: iso(early) });

      // By the time they happened: the late one is first, though it was written last.
      expect((await j.checkInRows(ana.crawlId)).map((row) => row.id)).toEqual([
        late.checkInId,
        onTime.checkInId,
      ]);
      expect((await j.crawlFeed(ana.crawlId)).at(-1)).toMatchObject({
        record_id: late.checkInId,
        record: { happenedAt: iso(early) },
      });
    });

    const as = (device: SignedIn) =>
      request(app.getHttpServer())
        .post('/sync/push')
        .set('Authorization', `Bearer ${device.token}`);
  });

  describe('after the crawl has ended', () => {
    /** Ana's crawl with Borut, ended five minutes ago. (A token lasts fifteen.) */
    async function ended() {
      const ana = await j.adminWithCrawl('Ana');
      const borut = await member(ana, 'Borut');
      clock.advance(200);
      ok(await j.end(ana, ana.crawlId));
      const endedAt = clock.now();
      clock.advance(300);
      return { ana, borut, endedAt };
    }

    it('a check-in made before the end is accepted whenever it arrives, and lands at its time', async () => {
      const { ana, borut, endedAt } = await ended();
      const before = await j.crawlFeed(ana.crawlId);
      const personsBefore = [await j.personFeed(ana), await j.personFeed(borut)];
      const at = later(endedAt, -120);

      const action = await j.checkedIn(borut, ana.crawlId, {}, { happenedAt: iso(at) });

      // An ended crawl's feed grows: the new records come after those of the end.
      const feed = await j.crawlFeed(ana.crawlId);
      expect(feed.slice(0, before.length)).toEqual(before);
      expect(feed.slice(before.length)).toMatchObject([
        { kind: 'place' },
        { kind: 'check-in', record_id: action.checkInId, record: { happenedAt: iso(at) } },
      ]);
      expectGapless(feed);
      expect([await j.personFeed(ana), await j.personFeed(borut)]).toEqual(personsBefore);
      expect((await crawlTimes(ana.crawlId)).ended_at).toEqual(endedAt);
      // The other member reads it with the rest.
      const { crawl } = await j.pull(ana, ana.crawlId, before.length);
      expect(crawl).toMatchObject({ status: 'ok', position: feed.length, more: false });
    });

    it('a check-in timed at the end, or up to 30 seconds after it, lands at the end', async () => {
      const { ana, borut, endedAt } = await ended();
      for (const seconds of [0, 1, 30]) {
        await j.checkedIn(borut, ana.crawlId, {}, { happenedAt: iso(later(endedAt, seconds)) });
      }
      const rows = await j.checkInRows(ana.crawlId);
      expect(rows.map((row) => row.happened_at)).toEqual([endedAt, endedAt, endedAt]);
    });

    it('a check-in made after the end is refused crawl_ended, and nothing is written', async () => {
      const { ana, borut, endedAt } = await ended();
      const before = await everything(ana.crawlId, ana, borut);

      for (const at of [
        later(endedAt, 30.001),
        later(endedAt, 31),
        later(endedAt, 300),
        clock.now(),
      ]) {
        const action = j.checkInAction(ana.crawlId, {}, { happenedAt: iso(at) });
        expect(results(await j.push(borut, [action]))).toEqual([refused(action, 'crawl_ended')]);
      }

      expect(await everything(ana.crawlId, ana, borut)).toEqual(before);
    });

    it('a crawl that is full says so to a member, after the end too', async () => {
      const { ana, borut, endedAt } = await ended();
      const first = await j.checkedIn(ana, ana.crawlId, {}, { happenedAt: iso(endedAt) });
      await fill(ana.crawlId, (first.place as { id: string }).id);
      const action = j.checkInAction(ana.crawlId, {}, { happenedAt: iso(endedAt) });
      expect(results(await j.push(borut, [action]))).toEqual([refused(action, 'crawl_full')]);
    });
  });

  describe('someone who left', () => {
    /** Ana's crawl with Borut and Cene; Borut left five minutes ago. (A token lasts fifteen.) */
    async function borutLeft() {
      const ana = await j.adminWithCrawl('Ana');
      const borut = await member(ana, 'Borut');
      const cene = await member(ana, 'Cene');
      clock.advance(200);
      ok(await j.leave(borut, ana.crawlId));
      const leftAt = clock.now();
      const cap = (await j.crawlFeed(ana.crawlId)).length;
      clock.advance(300);
      return { ana, borut, cene, leftAt, cap };
    }

    it('what they made before leaving is accepted when it arrives: the crew gets it, and they get nothing', async () => {
      const { ana, borut, cene, leftAt, cap } = await borutLeft();
      const borutBefore = await j.personFeed(borut);
      const at = later(leftAt, -120);

      const action = j.checkInAction(ana.crawlId, {}, { happenedAt: iso(at) });
      const res = await j.push(borut, [action]);

      // The answer is the word "accepted" and no more.
      expect(res.body).toEqual({ results: [accepted(action)] });
      expect(await j.checkInRows(ana.crawlId)).toMatchObject([
        { id: action.checkInId, person_id: borut.personId, person_name: 'Borut', happened_at: at },
      ]);
      const feed = await j.crawlFeed(ana.crawlId);
      expect(feed).toHaveLength(cap + 2);
      const crew = await j.pull(cene, ana.crawlId, cap);
      expect(crew.crawl).toMatchObject({ status: 'ok', position: cap + 2 });
      expect(crew.text).toContain(action.checkInId);
      // Their own feed is told nothing, and the crawl's still ends for them where they left.
      expect(await j.personFeed(borut)).toEqual(borutBefore);
      for (const after of [0, cap, cap + 1, cap + 2, 1000]) {
        const mine = await j.pull(borut, ana.crawlId, after);
        expect(mine.crawl).toMatchObject({ status: 'ok', position: cap, more: false });
        expect(mine.text).not.toContain(action.checkInId);
        expect(mine.text).not.toContain('check-in');
      }
    });

    it('a check-in timed at their leaving, or up to 30 seconds after it, lands at that moment', async () => {
      const { ana, borut, leftAt } = await borutLeft();
      for (const seconds of [0, 1, 30]) {
        await j.checkedIn(borut, ana.crawlId, {}, { happenedAt: iso(later(leftAt, seconds)) });
      }
      const rows = await j.checkInRows(ana.crawlId);
      expect(rows.map((row) => row.happened_at)).toEqual([leftAt, leftAt, leftAt]);
    });

    it('a check-in timed after they left is refused as for anyone who is not in the crawl', async () => {
      const { ana, borut, cene, leftAt } = await borutLeft();
      const before = await everything(ana.crawlId, ana, borut, cene);

      for (const at of [
        later(leftAt, 30.001),
        later(leftAt, 31),
        later(leftAt, 300),
        clock.now(),
      ]) {
        const action = j.checkInAction(ana.crawlId, {}, { happenedAt: iso(at) });
        expect(results(await j.push(borut, [action]))).toEqual([refused(action, 'not_in_crawl')]);
      }

      expect(await everything(ana.crawlId, ana, borut, cene)).toEqual(before);
    });

    it('once the crawl has ended they are still answered by their leaving, never by the end', async () => {
      const { ana, borut, leftAt } = await borutLeft();
      ok(await j.end(ana, ana.crawlId));
      const endedAt = clock.now();
      clock.advance(200);

      // After they left and before the end: not theirs to make, and the answer is not the end's.
      for (const at of [later(leftAt, 120), later(endedAt, 5), later(endedAt, 120)]) {
        const action = j.checkInAction(ana.crawlId, {}, { happenedAt: iso(at) });
        expect(results(await j.push(borut, [action]))).toEqual([refused(action, 'not_in_crawl')]);
      }
      const before = later(leftAt, -60);
      const action = await j.checkedIn(borut, ana.crawlId, {}, { happenedAt: iso(before) });
      expect(await j.checkInRows(ana.crawlId)).toMatchObject([
        { id: action.checkInId, happened_at: before },
      ]);
      // The crawl has ended, so now they read all of it, their own check-in too.
      const all = await j.pull(borut, ana.crawlId, 0);
      expect(all.text).toContain(action.checkInId);
    });

    it('a full crawl tells them so only for a time they were in it', async () => {
      const { ana, borut, leftAt } = await borutLeft();
      const first = await j.checkedIn(ana, ana.crawlId);
      await fill(ana.crawlId, (first.place as { id: string }).id);

      const after = j.checkInAction(ana.crawlId, {}, { happenedAt: iso(later(leftAt, 300)) });
      expect(results(await j.push(borut, [after]))).toEqual([refused(after, 'not_in_crawl')]);
      const before = j.checkInAction(ana.crawlId, {}, { happenedAt: iso(later(leftAt, -120)) });
      expect(results(await j.push(borut, [before]))).toEqual([refused(before, 'crawl_full')]);
    });

    it('with one of their own old check-in IDs they are answered as at any time, full or not', async () => {
      const { ana, borut, leftAt } = await borutLeft();
      const at = { happenedAt: iso(later(leftAt, -120)) };
      const own = await j.checkedIn(borut, ana.crawlId, {}, at);
      const again = () => j.checkInAction(ana.crawlId, {}, { ...at, checkInId: own.checkInId });

      const notFull = again();
      expect(results(await j.push(borut, [notFull]))).toEqual([refused(notFull, 'invalid_action')]);
      await fill(ana.crawlId, (own.place as { id: string }).id);
      const full = again();
      expect(results(await j.push(borut, [full]))).toEqual([refused(full, 'invalid_action')]);
    });

    it('a member with a row of an earlier leaving beside their own is a member: the row is not looked at', async () => {
      const ana = await j.adminWithCrawl('Ana');
      const borut = await member(ana, 'Borut');
      // As an API of an earlier version could leave it: nothing makes this state now.
      await ds.query(
        `INSERT INTO crawl_past_members (crawl_id, person_id, how, at, feed_seq_at)
         VALUES ($1, $2, 'left', $3, 2)`,
        [ana.crawlId, borut.personId, clock.now()],
      );
      clock.advance(120);

      await j.checkedIn(borut, ana.crawlId);
      expect(await j.checkInRows(ana.crawlId)).toMatchObject([{ happened_at: clock.now() }]);
    });

    it('let back in, they check in as a member again, at any time', async () => {
      const { ana, borut } = await borutLeft();
      await j.letIn(ana, borut);
      clock.advance(60);
      await j.checkedIn(borut, ana.crawlId);
      expect(await j.checkInRows(ana.crawlId)).toMatchObject([{ happened_at: clock.now() }]);
    });
  });

  describe('a push that names crawls', () => {
    it('takes check-ins into two crawls of the person in one batch: the one they are in and one that ended', async () => {
      const ana = await j.adminWithCrawl('Ana');
      const old = ana.crawlId;
      clock.advance(200);
      const madeAt = clock.now();
      clock.advance(200);
      ok(await j.end(ana, old));
      clock.advance(200);
      const crawlId = uuidV7();
      await j.accepted(await j.push(ana, [{ type: 'start-crawl', crawlId }]));

      const late = j.checkInAction(old, {}, { happenedAt: iso(madeAt) });
      const now = j.checkInAction(crawlId);
      const res = await j.push(ana, [now, late]);

      expect(results(res)).toEqual([accepted(now), accepted(late)]);
      expect(await j.checkInRows(old)).toMatchObject([{ happened_at: madeAt }]);
      expect(await j.checkInRows(crawlId)).toHaveLength(1);
      expectGapless(await j.crawlFeed(old));
      expectGapless(await j.crawlFeed(crawlId));
    });
  });
});
