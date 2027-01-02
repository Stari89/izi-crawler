import { FEED_PAGE_SIZE, leaveCrawlResponseSchema } from '@izi-crawler/shared';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import { uuidV7 } from './support/device.js';
import {
  type Admin,
  type SignedIn,
  expectGapless,
  joining,
  withoutNameOf,
} from './support/joining.js';

describe('leaving a crawl', () => {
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

  const feedSeq = async (crawlId: string): Promise<number> =>
    Number((await ds.query('SELECT feed_seq FROM crawls WHERE id = $1', [crawlId]))[0].feed_seq);
  const crawlRow = async (crawlId: string) =>
    (await ds.query('SELECT ended_at, invite_code FROM crawls WHERE id = $1', [crawlId]))[0] as
      { ended_at: Date | null; invite_code: string | null } | undefined;
  const past = (
    crawlId: string,
  ): Promise<{ person_id: string; how: string; at: Date; feed_seq_at: string }[]> =>
    ds.query(
      'SELECT person_id, how, at, feed_seq_at FROM crawl_past_members WHERE crawl_id = $1 ORDER BY at, person_id',
      [crawlId],
    );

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

  async function left(device: SignedIn, crawlId: string): Promise<void> {
    const res = await j.leave(device, crawlId);
    if (res.status !== 200) throw new Error(`leave: ${res.status} ${JSON.stringify(res.body)}`);
  }

  /** The crawl's page of a pull, which must be readable. */
  async function page(device: SignedIn, crawlId: string, after = 0) {
    const { crawl, text } = await j.pull(device, crawlId, after);
    if (crawl.status !== 'ok') throw new Error(`The crawl's feed is ${crawl.status}`);
    return { ...crawl, seqs: crawl.changes.map((change) => change.seq), text };
  }

  /**
   * Reads a crawl's feed the way a device does: each pull asks after the position the last one
   * answered, until there is no more, and a position is kept even when it is lower.
   */
  function reader(device: SignedIn, crawlId: string) {
    const seen: number[] = [];
    let position = 0;
    return {
      seen,
      get position() {
        return position;
      },
      async read(): Promise<void> {
        for (let i = 0; i < 50; i++) {
          const one = await page(device, crawlId, position);
          seen.push(...one.seqs);
          position = one.position;
          if (!one.more) return;
        }
        throw new Error('The feed did not end');
      },
    };
  }

  describe('a plain member leaves', () => {
    it('is taken out, is told so in their own feed, and the others see the member go', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      const crawlBefore = await j.crawlFeed(ana.crawlId);
      const borutBefore = await j.personFeed(borut);
      const anaBefore = await j.personFeed(ana);
      const ceneBefore = await j.personFeed(cene);
      const leftAt = iso(clock.now());

      const res = await j.leave(borut, ana.crawlId);

      expect(res.status).toBe(200);
      const record = {
        id: ana.crawlId,
        name: null,
        startedAt: expect.any(String),
        endedAt: null,
        leftAt,
      };
      expect(res.body).toEqual({ crawl: record });
      expect(leaveCrawlResponseSchema.parse(res.body)).toEqual(res.body);
      expect(await j.members(ana.crawlId)).toEqual([
        { person_id: ana.personId, is_admin: true },
        { person_id: cene.personId, is_admin: false },
      ]);
      expect((await j.crawlFeed(ana.crawlId)).slice(crawlBefore.length)).toMatchObject([
        { kind: 'member', record_id: borut.personId, record: null },
      ]);
      expect((await j.personFeed(borut)).slice(borutBefore.length)).toMatchObject([
        { kind: 'crawl', record_id: ana.crawlId, record },
      ]);
      // Nobody else's own feed is written: the others read the crawl's.
      expect(await j.personFeed(ana)).toEqual(anaBefore);
      expect(await j.personFeed(cene)).toEqual(ceneBefore);
      expect(await past(ana.crawlId)).toEqual([
        {
          person_id: borut.personId,
          how: 'left',
          at: clock.now(),
          feed_seq_at: String(await feedSeq(ana.crawlId)),
        },
      ]);
      expect((await crawlRow(ana.crawlId))!.ended_at).toBeNull();
      expectGapless(await j.crawlFeed(ana.crawlId));
      expectGapless(await j.personFeed(borut));
    });

    it('leaving twice answers the same both times and changes nothing the second time', async () => {
      const { ana, borut } = await crawlOfThree();
      const first = await j.leave(borut, ana.crawlId);
      clock.advance(60);
      // What happened since is not in the second answer: it is the record they were given.
      expect((await j.settings(ana, ana.crawlId, { name: 'Since Borut' })).status).toBe(200);
      const crawlBefore = await j.crawlFeed(ana.crawlId);
      const borutBefore = await j.personFeed(borut);
      const pastBefore = await past(ana.crawlId);

      const second = await j.leave(borut, ana.crawlId);

      expect(second.status).toBe(200);
      expect(second.body).toEqual(first.body);
      expect(await j.crawlFeed(ana.crawlId)).toEqual(crawlBefore);
      expect(await j.personFeed(borut)).toEqual(borutBefore);
      expect(await past(ana.crawlId)).toEqual(pastBefore);
    });

    it('can start a crawl of their own afterwards, and the one they left is not touched by it', async () => {
      const { ana, borut } = await crawlOfThree();
      await left(borut, ana.crawlId);
      const crawlBefore = await j.crawlFeed(ana.crawlId);

      await j.accepted(await j.push(borut, [{ type: 'start-crawl', crawlId: uuidV7() }]));
      await j.accepted(await j.push(borut, [{ type: 'set-name', name: 'Borut the Second' }]));

      // A new name goes to the crawls the person is in, never to one they left.
      expect(await j.crawlFeed(ana.crawlId)).toEqual(crawlBefore);
    });
  });

  describe('who may call it', () => {
    it('needs a token', async () => {
      const ana = await j.adminWithCrawl();
      const res = await request(app.getHttpServer()).post(`/crawls/${ana.crawlId}/leave`);
      expect(res.status).toBe(401);
    });

    it('a stranger, a waiting person and a declined one get the 404 of a crawl that does not exist', async () => {
      const ana = await j.adminWithCrawl();
      const stranger = await j.person('Stranger');
      const waiting = await j.person('Waiting');
      const declined = await j.person('Declined');
      await j.asked(waiting, ana);
      const declinedId = await j.asked(declined, ana);
      expect((await j.answer(ana, ana.crawlId, declinedId, 'decline')).status).toBe(200);
      const before = await j.crawlFeed(ana.crawlId);

      for (const outsider of [stranger, waiting, declined]) {
        for (const crawlId of [ana.crawlId, uuidV7(), 'not-an-id']) {
          const res = await j.leave(outsider, crawlId);
          expect(res.status).toBe(404);
          expect(res.body).toEqual(NOT_FOUND);
        }
      }
      expect(await j.crawlFeed(ana.crawlId)).toEqual(before);
      expect(await past(ana.crawlId)).toEqual([]);
    });

    it('a member of a crawl that has ended cannot leave it: 409 crawl_ended', async () => {
      const { ana, borut } = await crawlOfThree();
      expect((await j.end(ana, ana.crawlId)).status).toBe(200);

      const res = await j.leave(borut, ana.crawlId);

      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: 'crawl_ended' });
      expect(await j.members(ana.crawlId)).toHaveLength(3);
      expect(await past(ana.crawlId)).toEqual([]);
    });

    it('someone who left gets their record again after the crawl ended, now with the end', async () => {
      const { ana, borut } = await crawlOfThree();
      const leftAt = iso(clock.now());
      await left(borut, ana.crawlId);
      clock.advance(60);
      const endedAt = iso(clock.now());
      expect((await j.end(ana, ana.crawlId)).status).toBe(200);

      const res = await j.leave(borut, ana.crawlId);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ crawl: { id: ana.crawlId, leftAt, endedAt } });
    });

    it('someone who left is a stranger to every other call on the crawl', async () => {
      const { ana, borut } = await crawlOfThree();
      const waiting = await j.person('Waiting');
      const requestId = await j.asked(waiting, ana);
      await left(borut, ana.crawlId);
      const before = await j.crawlFeed(ana.crawlId);

      for (const res of [
        await j.end(borut, ana.crawlId),
        await j.settings(borut, ana.crawlId, { letsIn: 'members' }),
        await j.settings(borut, ana.crawlId, { name: 'Mine' }),
        await j.answer(borut, ana.crawlId, requestId, 'let-in'),
        await j.answer(borut, ana.crawlId, requestId, 'decline'),
      ]) {
        expect(res.status).toBe(404);
        expect(res.body).toEqual(NOT_FOUND);
      }
      expect(await j.crawlFeed(ana.crawlId)).toEqual(before);
    });

    it('and to the calls on a check-in: their own included, whatever ID and place they send', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      const mine = await j.checkedIn(borut, ana.crawlId, { name: 'Mine' });
      const crews = await j.checkedIn(cene, ana.crawlId, { name: 'Crew' });
      expect((await j.undo(ana, ana.crawlId, crews.checkInId)).status).toBe(200);
      const other = await j.adminWithCrawl('Other');
      await j.checkedIn(other, other.crawlId, { name: 'Elsewhere' });
      await left(borut, ana.crawlId);
      const before = await j.crawlFeed(ana.crawlId);

      for (const res of [
        await j.undo(borut, ana.crawlId, mine.checkInId),
        await j.changeVenue(borut, ana.crawlId, mine.checkInId),
      ]) {
        expect(res.status).toBe(404);
        expect(res.body).toEqual(NOT_FOUND);
      }
      await j.expectCheckInCallsRefused(borut, ana.crawlId);
      expect(await j.crawlFeed(ana.crawlId)).toEqual(before);
      // After the end too: they read the crawl then, and still change nothing of it.
      expect((await j.end(ana, ana.crawlId)).status).toBe(200);
      await j.expectCheckInCallsRefused(borut, ana.crawlId);
    });
  });

  describe('the admin role', () => {
    it('passes to the member who has been in the crawl longest when the only admin leaves', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      const before = (await j.crawlFeed(ana.crawlId)).length;
      const borutBefore = await j.personFeed(borut);

      expect((await j.leave(ana, ana.crawlId)).status).toBe(200);

      expect(await j.members(ana.crawlId)).toEqual([
        { person_id: borut.personId, is_admin: true },
        { person_id: cene.personId, is_admin: false },
      ]);
      expect((await j.crawlFeed(ana.crawlId)).slice(before)).toMatchObject([
        { kind: 'member', record_id: ana.personId, record: null },
        { kind: 'member', record_id: borut.personId, record: { name: 'Borut', isAdmin: true } },
      ]);
      // The role is in the crawl's feed only.
      expect(await j.personFeed(borut)).toEqual(borutBefore);
      // The leaver reads their own going and the role passing on, and no further.
      expect((await past(ana.crawlId))[0]!.feed_seq_at).toBe(String(before + 2));
      // The starter stays the starter: they left, they did not delete their data.
      const [row] = await ds.query('SELECT started_by FROM crawls WHERE id = $1', [ana.crawlId]);
      expect(row.started_by).toBe(ana.personId);
      // The new admin can do what an admin does.
      expect((await j.settings(borut, ana.crawlId, { name: 'Ours now' })).status).toBe(200);
      expect((await j.settings(cene, ana.crawlId, { name: 'Mine' })).status).toBe(403);
    });

    it('on a tie it passes to the lowest person ID', async () => {
      const ana = await j.adminWithCrawl();
      const one = await j.person('One');
      const two = await j.person('Two');
      clock.advance(60);
      const [lowest, highest] = [one, two].sort((a, b) => (a.personId < b.personId ? -1 : 1)) as [
        SignedIn,
        SignedIn,
      ];
      // The one with the higher ID is let in first: the order of the rows must not decide.
      await j.letIn(ana, highest);
      await j.letIn(ana, lowest);

      expect((await j.leave(ana, ana.crawlId)).status).toBe(200);

      expect((await j.members(ana.crawlId)).filter((m) => m.is_admin)).toEqual([
        { person_id: lowest.personId, is_admin: true },
      ]);
    });

    it('stays where it is when another admin remains, and when a plain member leaves', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      await ds.query(
        'UPDATE crawl_members SET is_admin = true WHERE crawl_id = $1 AND person_id = $2',
        [ana.crawlId, cene.personId],
      );
      const before = (await j.crawlFeed(ana.crawlId)).length;

      expect((await j.leave(ana, ana.crawlId)).status).toBe(200);

      expect(await j.members(ana.crawlId)).toEqual([
        { person_id: borut.personId, is_admin: false },
        { person_id: cene.personId, is_admin: true },
      ]);
      expect((await j.crawlFeed(ana.crawlId)).slice(before).map((c) => c.kind)).toEqual(['member']);

      expect((await j.leave(borut, ana.crawlId)).status).toBe(200);
      expect(await j.members(ana.crawlId)).toEqual([{ person_id: cene.personId, is_admin: true }]);
    });
  });

  describe('the last member leaves', () => {
    it('ends the crawl: no code, no member, and the leaver has it as left and ended', async () => {
      const ana = await j.adminWithCrawl();
      clock.advance(60);
      const before = (await j.crawlFeed(ana.crawlId)).length;
      const anaBefore = (await j.personFeed(ana)).length;
      const at = iso(clock.now());

      const res = await j.leave(ana, ana.crawlId);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ crawl: { id: ana.crawlId, leftAt: at, endedAt: at } });
      expect(await crawlRow(ana.crawlId)).toEqual({ ended_at: clock.now(), invite_code: null });
      expect(await j.members(ana.crawlId)).toEqual([]);
      expect((await j.crawlFeed(ana.crawlId)).slice(before)).toMatchObject([
        { kind: 'member', record_id: ana.personId, record: null },
        { kind: 'crawl', record: { endedAt: at } },
        { kind: 'crawl-details', record: { inviteCode: null, startedByName: 'Ana' } },
      ]);
      // One record in the leaver's own feed, not one for leaving and one for the end.
      expect((await j.personFeed(ana)).slice(anaBefore)).toMatchObject([
        { kind: 'crawl', record_id: ana.crawlId, record: { leftAt: at, endedAt: at } },
      ]);
      expect((await past(ana.crawlId))[0]).toMatchObject({
        person_id: ana.personId,
        how: 'left',
        feed_seq_at: String(await feedSeq(ana.crawlId)),
      });
      // The code is dead, and the person can start again.
      const other = await j.person('Other');
      expect((await j.ask(other, ana.code)).status).toBe(404);
      await j.accepted(await j.push(ana, [{ type: 'start-crawl', crawlId: uuidV7() }]));
      expectGapless(await j.crawlFeed(ana.crawlId));
      expectGapless(await j.personFeed(ana));
    });

    it('everyone who left earlier is told the end, each with their own leaving time, and reads it all', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      const borutLeftAt = iso(clock.now());
      await left(borut, ana.crawlId);
      clock.advance(60);
      const ceneLeftAt = iso(clock.now());
      await left(cene, ana.crawlId);
      clock.advance(60);
      const borutBefore = (await j.personFeed(borut)).length;
      const ceneBefore = (await j.personFeed(cene)).length;
      const endedAt = iso(clock.now());

      expect((await j.leave(ana, ana.crawlId)).status).toBe(200);

      expect((await j.personFeed(borut)).slice(borutBefore)).toMatchObject([
        { kind: 'crawl', record: { id: ana.crawlId, leftAt: borutLeftAt, endedAt } },
      ]);
      expect((await j.personFeed(cene)).slice(ceneBefore)).toMatchObject([
        { kind: 'crawl', record: { id: ana.crawlId, leftAt: ceneLeftAt, endedAt } },
      ]);
      const last = await feedSeq(ana.crawlId);
      for (const one of [ana, borut, cene]) {
        const all = await page(one, ana.crawlId);
        expect(all.seqs).toEqual(Array.from({ length: last }, (_, i) => i + 1));
        expect(all.position).toBe(last);
        expectGapless(await j.personFeed(one));
      }
    });

    it('ends the requests with it: a waiting person is told, a declined request just goes', async () => {
      const ana = await j.adminWithCrawl();
      const waiting = await j.person('Waiting');
      const declined = await j.person('Declined');
      const waitingId = await j.asked(waiting, ana);
      const declinedId = await j.asked(declined, ana);
      expect((await j.answer(ana, ana.crawlId, declinedId, 'decline')).status).toBe(200);
      const before = (await j.crawlFeed(ana.crawlId)).length;

      expect((await j.leave(ana, ana.crawlId)).status).toBe(200);

      expect(await j.requestRows(ana.crawlId)).toEqual([]);
      expect((await j.crawlFeed(ana.crawlId)).slice(before).map((c) => c.kind)).toEqual([
        'member',
        'join-request',
        'crawl',
        'crawl-details',
      ]);
      expect((await j.personFeed(waiting)).at(-1)).toMatchObject({
        kind: 'join-request',
        record_id: waitingId,
        // The card they hold, not the crawl at its end: that nobody was left is not theirs to know.
        record: { status: 'ended', memberCount: 1 },
      });
      expect((await j.personFeed(declined)).at(-1)).toMatchObject({
        kind: 'join-request',
        record_id: declinedId,
        record: null,
      });
      // Neither of them gets anything of the crawl, ended or not.
      for (const one of [waiting, declined]) {
        expect((await j.pull(one, ana.crawlId)).crawl).toEqual({
          crawlId: ana.crawlId,
          status: 'unavailable',
        });
        expect((await j.personFeed(one)).some((c) => c.kind === 'crawl')).toBe(false);
      }
    });
  });

  describe('what someone who left receives while the crawl is on', () => {
    /** Borut leaves; then the crawl is renamed, Dora is let in, Eva asks, and Cene is renamed. */
    async function leftAndThenMuchHappened() {
      const { ana, borut, cene } = await crawlOfThree();
      const member = reader(borut, ana.crawlId);
      await member.read();
      await left(borut, ana.crawlId);
      const cap = await feedSeq(ana.crawlId);
      const borutFeed = await j.personFeed(borut);

      clock.advance(60);
      expect((await j.settings(ana, ana.crawlId, { name: 'After Borut' })).status).toBe(200);
      expect((await j.settings(ana, ana.crawlId, { letsIn: 'members' })).status).toBe(200);
      const dora = await j.person('Dora Later');
      await j.letIn(ana, dora);
      const eva = await j.person('Eva Later');
      const evaRequest = await j.asked(eva, ana);
      await j.accepted(await j.push(cene, [{ type: 'set-name', name: 'Cene Renamed' }]));
      const secret = [
        'After Borut',
        'Dora Later',
        dora.personId,
        'Eva Later',
        evaRequest,
        'Cene Renamed',
      ];
      return { ana, borut, cene, dora, member, cap, borutFeed, secret };
    }

    it('the crawl’s feed ends for them at the moment they left, their own going included', async () => {
      const { ana, borut, cap, secret } = await leftAndThenMuchHappened();
      const last = await feedSeq(ana.crawlId);
      expect(last).toBeGreaterThan(cap + 5);

      const all = await page(borut, ana.crawlId);

      expect(all.seqs).toEqual(Array.from({ length: cap }, (_, i) => i + 1));
      expect(all.position).toBe(cap);
      expect(all.more).toBe(false);
      expect(all.changes.at(-1)).toMatchObject({ kind: 'member', id: borut.personId, gone: true });
      for (const word of secret) expect(all.text).not.toContain(word);
      // A member gets all of it, so the difference is the cap and nothing else.
      expect((await page(ana, ana.crawlId)).position).toBe(last);
    });

    it('a pull from where they are answers nothing, and their number, never the feed’s', async () => {
      const { ana, borut, cap, secret } = await leftAndThenMuchHappened();
      const last = await feedSeq(ana.crawlId);

      const atCap = await page(borut, ana.crawlId, cap);

      expect(atCap.changes).toEqual([]);
      expect(atCap.position).toBe(cap);
      expect(atCap.position).not.toBe(last);
      expect(atCap.more).toBe(false);
      for (const word of secret) expect(atCap.text).not.toContain(word);
      expect(atCap.text).not.toContain(`"position":${last}`);
    });

    it('a position beyond theirs starts their feed again and still ends at their number', async () => {
      const { ana, borut, cap, secret } = await leftAndThenMuchHappened();
      const last = await feedSeq(ana.crawlId);

      for (const after of [cap + 1, last - 1, last, last + 50]) {
        const again = await page(borut, ana.crawlId, after);
        expect(again.seqs).toEqual(Array.from({ length: cap }, (_, i) => i + 1));
        expect(again.position).toBe(cap);
        expect(again.more).toBe(false);
        for (const word of secret) expect(again.text).not.toContain(word);
      }
      // So nothing tells the real last number apart from any other number beyond theirs.
      const atLast = await page(borut, ana.crawlId, last);
      const beyond = await page(borut, ana.crawlId, last + 1);
      expect(atLast.changes).toEqual(beyond.changes);
      expect(atLast.position).toBe(beyond.position);
    });

    it('their own feed is told nothing until the crawl ends', async () => {
      const { ana, borut, borutFeed, secret } = await leftAndThenMuchHappened();

      expect(await j.personFeed(borut)).toEqual(borutFeed);
      const { person, text } = await j.pull(borut, ana.crawlId, 0, borutFeed.length);
      expect(person.changes).toEqual([]);
      expect(person.position).toBe(borutFeed.length);
      for (const word of secret) expect(text).not.toContain(word);
    });

    it('a device that keeps pulling never has a number twice or a gap, before and after the end', async () => {
      const { ana, cene, member, cap } = await leftAndThenMuchHappened();

      await member.read();
      expect(member.position).toBe(cap);
      // More happens, and the device pulls again and again: it stays where it is.
      expect((await j.settings(ana, ana.crawlId, { name: 'Later still' })).status).toBe(200);
      await member.read();
      await member.read();
      expect(member.position).toBe(cap);
      expect(member.seen).toEqual(Array.from({ length: cap }, (_, i) => i + 1));

      await left(cene, ana.crawlId);
      await member.read();
      expect(member.position).toBe(cap);

      clock.advance(60);
      expect((await j.end(ana, ana.crawlId)).status).toBe(200);
      const last = await feedSeq(ana.crawlId);
      await member.read();
      // From the end on, all of it: exactly the changes it had not been given, in order.
      expect(member.position).toBe(last);
      expect(member.seen).toEqual(Array.from({ length: last }, (_, i) => i + 1));
      await member.read();
      expect(member.seen).toHaveLength(last);
    });

    it('a device that first pulls after leaving reads up to its number, and the rest at the end', async () => {
      const { ana, borut, cap } = await leftAndThenMuchHappened();
      const late = reader(borut, ana.crawlId);

      await late.read();
      expect(late.seen).toEqual(Array.from({ length: cap }, (_, i) => i + 1));
      expect((await j.end(ana, ana.crawlId)).status).toBe(200);
      await late.read();

      const last = await feedSeq(ana.crawlId);
      expect(late.seen).toEqual(Array.from({ length: last }, (_, i) => i + 1));
    });

    it('a late check-in of their own is the crew’s and not theirs: their numbers stay 1, 2, 3 across it and the end', async () => {
      const { ana, borut, cene, member, cap, borutFeed } = await leftAndThenMuchHappened();
      const leftAt = (borutFeed.at(-1)!.record as { leftAt: string }).leftAt;
      const madeAt = new Date(new Date(leftAt).getTime() - 30_000).toISOString();
      await member.read();
      expect(member.position).toBe(cap);

      // Made before they left, sent after: accepted, and written beyond their number.
      const mine = j.checkInAction(ana.crawlId, { name: 'Late Place' }, { happenedAt: madeAt });
      const res = await j.push(borut, [mine]);
      expect(res.body).toEqual({ results: [{ id: mine.id, status: 'accepted' }] });
      const crews = await j.checkedIn(cene, ana.crawlId, { name: 'Crew Place' });
      expect(await feedSeq(ana.crawlId)).toBeGreaterThan(cap + 3);

      await member.read();
      await member.read();
      expect(member.position).toBe(cap);
      expect(member.seen).toEqual(Array.from({ length: cap }, (_, i) => i + 1));
      for (const after of [0, cap, cap + 1, 1000]) {
        const { crawl, person, text } = await j.pull(borut, ana.crawlId, after, borutFeed.length);
        expect(crawl).toMatchObject({ status: 'ok', position: cap, more: false });
        expect(person.changes).toEqual([]);
        for (const word of ['Late Place', 'Crew Place', mine.checkInId, crews.checkInId]) {
          expect(text).not.toContain(word);
        }
      }
      // One made after they left is not theirs to make, and the answer says nothing of the crawl.
      const tooLate = j.checkInAction(ana.crawlId);
      expect((await j.push(borut, [tooLate])).body).toEqual({
        results: [
          {
            id: tooLate.id,
            status: 'refused',
            code: 'not_in_crawl',
            reason: 'You are not in this crawl',
          },
        ],
      });

      clock.advance(60);
      expect((await j.end(ana, ana.crawlId)).status).toBe(200);
      const last = await feedSeq(ana.crawlId);
      await member.read();
      // From the end on all of it, their own check-in among it, and every number once.
      expect(member.position).toBe(last);
      expect(member.seen).toEqual(Array.from({ length: last }, (_, i) => i + 1));
      expect((await j.pull(borut, ana.crawlId, cap)).text).toContain(mine.checkInId);
    });

    it('the end tells them, with when they left, and a member with no leaving time', async () => {
      const { ana, borut, cene, borutFeed } = await leftAndThenMuchHappened();
      const leftAt = (borutFeed.at(-1)!.record as { leftAt: string }).leftAt;
      clock.advance(60);
      const endedAt = iso(clock.now());

      expect((await j.end(ana, ana.crawlId)).status).toBe(200);

      expect((await j.personFeed(borut)).slice(borutFeed.length)).toEqual([
        expect.objectContaining({
          kind: 'crawl',
          record_id: ana.crawlId,
          record: {
            id: ana.crawlId,
            name: 'After Borut',
            startedAt: expect.any(String),
            endedAt,
            leftAt,
          },
        }),
      ]);
      for (const member of [ana, cene]) {
        expect((await j.personFeed(member)).at(-1)).toMatchObject({
          kind: 'crawl',
          record: { endedAt, leftAt: null },
        });
      }
      expectGapless(await j.personFeed(borut));
      expectGapless(await j.crawlFeed(ana.crawlId));
    });

    it('the cap holds on the edge of a page: no "more" for what they may not read', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      await j.letIn(ana, borut);
      // Borut's going is one more change: it lands exactly on the last number of the first page.
      for (let i = 0; (await feedSeq(ana.crawlId)) < FEED_PAGE_SIZE - 1; i++) {
        expect((await j.settings(ana, ana.crawlId, { name: `Name ${i}` })).status).toBe(200);
      }
      await left(borut, ana.crawlId);
      expect(await feedSeq(ana.crawlId)).toBe(FEED_PAGE_SIZE);
      for (let i = 0; i < 5; i++) {
        expect((await j.settings(ana, ana.crawlId, { name: `Later ${i}` })).status).toBe(200);
      }

      const first = await page(borut, ana.crawlId);
      expect(first.seqs).toHaveLength(FEED_PAGE_SIZE);
      expect(first.position).toBe(FEED_PAGE_SIZE);
      expect(first.more).toBe(false);
      expect(first.text).not.toContain('Later');
      // A member's same pull says there is more.
      expect((await page(ana, ana.crawlId)).more).toBe(true);

      // And a cap beyond the first page: the second page ends at it.
      expect((await j.end(ana, ana.crawlId)).status).toBe(200);
      const whole = reader(borut, ana.crawlId);
      await whole.read();
      const last = await feedSeq(ana.crawlId);
      expect(last).toBeGreaterThan(FEED_PAGE_SIZE);
      expect(whole.seen).toEqual(Array.from({ length: last }, (_, i) => i + 1));
    });

    it('a cap in the middle of the second page: "more" on the first, the cap on the second', async () => {
      const ana = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      await j.letIn(ana, borut);
      for (let i = 0; (await feedSeq(ana.crawlId)) < FEED_PAGE_SIZE + 9; i++) {
        expect((await j.settings(ana, ana.crawlId, { name: `Name ${i}` })).status).toBe(200);
      }
      await left(borut, ana.crawlId);
      const cap = FEED_PAGE_SIZE + 10;
      for (let i = 0; i < 3; i++) {
        expect((await j.settings(ana, ana.crawlId, { name: `Later ${i}` })).status).toBe(200);
      }

      const first = await page(borut, ana.crawlId);
      expect(first.more).toBe(true);
      expect(first.position).toBe(FEED_PAGE_SIZE);
      const second = await page(borut, ana.crawlId, first.position);
      expect(second.seqs).toEqual(Array.from({ length: 10 }, (_, i) => FEED_PAGE_SIZE + 1 + i));
      expect(second.position).toBe(cap);
      expect(second.more).toBe(false);
      expect(second.text).not.toContain('Later');
    });
  });

  describe('someone who left asks to join again', () => {
    it('asks like anyone: they get their one request record, and still only the feed up to leaving', async () => {
      const { ana, borut } = await crawlOfThree();
      await left(borut, ana.crawlId);
      const cap = await feedSeq(ana.crawlId);
      expect((await j.settings(ana, ana.crawlId, { name: 'Renamed' })).status).toBe(200);
      const borutBefore = (await j.personFeed(borut)).length;

      const res = await j.ask(borut, ana.code);

      expect(res.status).toBe(200);
      // The card is what any asker gets: the name and the count as they are now.
      expect(res.body).toMatchObject({
        request: { status: 'waiting', crawlName: 'Renamed', memberCount: 2 },
      });
      expect((await j.personFeed(borut)).slice(borutBefore).map((c) => c.kind)).toEqual([
        'join-request',
      ]);
      expect((await j.crawlFeed(ana.crawlId)).at(-1)).toMatchObject({
        kind: 'join-request',
        record: { name: 'Borut', removedEarlier: false },
      });
      const capped = await page(borut, ana.crawlId);
      expect(capped.position).toBe(cap);
      expect(capped.seqs).toHaveLength(cap);
      // The crawl's side of their own request is beyond what they read, like everything since.
      // (The new name is in their own request's card, as for any asker; not in the crawl's page.)
      const crawlPage = JSON.stringify(capped.changes);
      expect(crawlPage).not.toContain('Renamed');
      expect(crawlPage).not.toContain(res.body.request.id);
    });

    it('let in: a plain member again, with a new joining time, no past row, and the whole feed', async () => {
      const { ana, borut } = await crawlOfThree();
      const device = reader(borut, ana.crawlId);
      // Borut becomes an admin, leaves, and comes back: the role does not come back with him.
      await ds.query(
        'UPDATE crawl_members SET is_admin = true WHERE crawl_id = $1 AND person_id = $2',
        [ana.crawlId, borut.personId],
      );
      await left(borut, ana.crawlId);
      await device.read();
      expect((await j.settings(ana, ana.crawlId, { name: 'While away' })).status).toBe(200);
      clock.advance(600);
      const backAt = iso(clock.now());

      await j.letIn(ana, borut);

      expect(await past(ana.crawlId)).toEqual([]);
      const [row] = await ds.query(
        'SELECT is_admin, joined_at FROM crawl_members WHERE crawl_id = $1 AND person_id = $2',
        [ana.crawlId, borut.personId],
      );
      expect(row).toEqual({ is_admin: false, joined_at: new Date(backAt) });
      expect((await j.personFeed(borut)).slice(-2)).toMatchObject([
        { kind: 'crawl', record: { id: ana.crawlId, leftAt: null, endedAt: null } },
        { kind: 'join-request', record: { status: 'let-in' } },
      ]);
      // The device goes on from where it stopped, through what it missed, with no gap.
      await device.read();
      const last = await feedSeq(ana.crawlId);
      expect(device.seen).toEqual(Array.from({ length: last }, (_, i) => i + 1));
      expect((await j.settings(borut, ana.crawlId, { name: 'Mine' })).status).toBe(403);

      // And can leave again: the new number is the one that counts.
      await left(borut, ana.crawlId);
      expect((await j.settings(ana, ana.crawlId, { name: 'Away again' })).status).toBe(200);
      await device.read();
      expect(device.position).toBe(last + 1);
      expect(await past(ana.crawlId)).toMatchObject([
        { person_id: borut.personId, how: 'left', feed_seq_at: String(last + 1) },
      ]);
    });

    it('declined: they stay someone who left, with the feed up to leaving', async () => {
      const { ana, borut } = await crawlOfThree();
      await left(borut, ana.crawlId);
      const cap = await feedSeq(ana.crawlId);
      const requestId = await j.asked(borut, ana);

      expect((await j.answer(ana, ana.crawlId, requestId, 'decline')).status).toBe(200);

      expect(await past(ana.crawlId)).toHaveLength(1);
      const capped = await page(borut, ana.crawlId);
      expect(capped.position).toBe(cap);
      expect((await j.personFeed(borut)).at(-1)).toMatchObject({
        kind: 'join-request',
        record: { status: 'declined' },
      });
    });

    it('while they wait the crawl ends: the request ends, and they are told the end as a leaver once', async () => {
      const { ana, borut } = await crawlOfThree();
      await left(borut, ana.crawlId);
      await j.asked(borut, ana);
      const before = (await j.personFeed(borut)).length;

      expect((await j.end(ana, ana.crawlId)).status).toBe(200);

      expect((await j.personFeed(borut)).slice(before)).toMatchObject([
        { kind: 'join-request', record: { status: 'ended' } },
        { kind: 'crawl', record: { endedAt: expect.any(String), leftAt: expect.any(String) } },
      ]);
      expectGapless(await j.personFeed(borut));
    });
  });

  describe('"Delete my data" and those who left', () => {
    const exists = async (table: string, id: string) =>
      (await ds.query(`SELECT 1 FROM ${table} WHERE id = $1`, [id])).length > 0;

    it('the last member deletes their data while others had left: the crawl ends, and they keep it', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      const borutLeftAt = iso(clock.now());
      await left(borut, ana.crawlId);
      await left(cene, ana.crawlId);
      const waiting = await j.person('Waiting');
      const waitingId = await j.asked(waiting, ana);
      clock.advance(60);
      const before = (await j.crawlFeed(ana.crawlId)).length;
      const endedAt = iso(clock.now());

      expect((await j.deleteMe(ana)).status).toBe(204);

      expect(await exists('persons', ana.personId)).toBe(false);
      expect(await crawlRow(ana.crawlId)).toEqual({ ended_at: clock.now(), invite_code: null });
      expect((await j.crawlFeed(ana.crawlId)).slice(before)).toMatchObject([
        { kind: 'member', record_id: ana.personId, record: null },
        { kind: 'join-request', record_id: waitingId, record: null },
        { kind: 'crawl', record: { endedAt } },
        { kind: 'crawl-details', record: { inviteCode: null, startedByName: null } },
      ]);
      expect((await j.personFeed(borut)).at(-1)).toMatchObject({
        kind: 'crawl',
        record: { id: ana.crawlId, endedAt, leftAt: borutLeftAt },
      });
      expect((await j.personFeed(waiting)).at(-1)).toMatchObject({
        kind: 'join-request',
        record: { status: 'ended' },
      });
      const last = await feedSeq(ana.crawlId);
      for (const one of [borut, cene]) {
        expect((await page(one, ana.crawlId)).seqs).toHaveLength(last);
        expectGapless(await j.personFeed(one));
      }
      expectGapless(await j.crawlFeed(ana.crawlId));
      const [{ started_by: startedBy }] = await ds.query(
        'SELECT started_by FROM crawls WHERE id = $1',
        [ana.crawlId],
      );
      expect(startedBy).toBeNull();
    });

    it('the last member of an ended crawl deletes their data: those who left still keep it', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      await left(borut, ana.crawlId);
      await left(cene, ana.crawlId);
      expect((await j.end(ana, ana.crawlId)).status).toBe(200);
      const before = (await j.crawlFeed(ana.crawlId)).length;
      const borutBefore = await j.personFeed(borut);

      expect((await j.deleteMe(ana)).status).toBe(204);

      expect(await exists('crawls', ana.crawlId)).toBe(true);
      expect((await j.crawlFeed(ana.crawlId)).slice(before)).toMatchObject([
        { kind: 'member', record_id: ana.personId, record: null },
        // She started it: the crawl no longer says who did.
        { kind: 'crawl-details', record_id: ana.crawlId, record: { startedByName: null } },
      ]);
      // It had ended already: nobody's own feed is written a second time.
      expect(await j.personFeed(borut)).toEqual(borutBefore);
      expect((await page(borut, ana.crawlId)).position).toBe(before + 2);
    });

    it('someone who left deletes their data: the row goes, and a crawl that is on is not told', async () => {
      const { ana, borut } = await crawlOfThree();
      await left(borut, ana.crawlId);
      const before = await j.crawlFeed(ana.crawlId);

      expect((await j.deleteMe(borut)).status).toBe(204);

      expect(await past(ana.crawlId)).toEqual([]);
      // Nothing is appended; what the feed held loses their name.
      expect(await j.crawlFeed(ana.crawlId)).toEqual(
        withoutNameOf(before, borut.personId, 'Borut'),
      );
      expect(await j.members(ana.crawlId)).toHaveLength(2);
      expect((await crawlRow(ana.crawlId))!.ended_at).toBeNull();
    });

    it('an ended crawl is deleted when the last person who could read it is gone', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      await left(borut, ana.crawlId);
      await left(cene, ana.crawlId);
      await left(ana, ana.crawlId);
      expect(await j.members(ana.crawlId)).toEqual([]);

      expect((await j.deleteMe(borut)).status).toBe(204);
      expect(await exists('crawls', ana.crawlId)).toBe(true);
      expect((await j.deleteMe(ana)).status).toBe(204);
      expect(await exists('crawls', ana.crawlId)).toBe(true);
      expect((await j.deleteMe(cene)).status).toBe(204);

      expect(await exists('crawls', ana.crawlId)).toBe(false);
      expect(await ds.query('SELECT 1 FROM crawl_changes')).toEqual([]);
      expect(await ds.query('SELECT 1 FROM crawl_past_members')).toEqual([]);
    });

    it('an ended crawl with a member left in it stays when someone who left deletes their data', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      await left(borut, ana.crawlId);
      expect((await j.end(ana, ana.crawlId)).status).toBe(200);

      expect((await j.deleteMe(borut)).status).toBe(204);
      expect(await exists('crawls', ana.crawlId)).toBe(true);
      expect((await j.deleteMe(cene)).status).toBe(204);
      expect(await exists('crawls', ana.crawlId)).toBe(true);
      // The last member goes, and nobody who left is there any more: nobody could read it.
      expect((await j.deleteMe(ana)).status).toBe(204);
      expect(await exists('crawls', ana.crawlId)).toBe(false);
    });

    it('someone who was removed keeps no crawl alive and reads nothing', async () => {
      const { ana, borut } = await crawlOfThree();
      await j.removed(ana, ana.crawlId, borut);

      expect((await j.pull(borut, ana.crawlId)).crawl).toEqual({
        crawlId: ana.crawlId,
        status: 'unavailable',
      });
      const res = await j.leave(borut, ana.crawlId);
      expect(res.status).toBe(404);
      expect(res.body).toEqual(NOT_FOUND);

      const borutBefore = await j.personFeed(borut);
      expect((await j.end(ana, ana.crawlId)).status).toBe(200);
      expect(await j.personFeed(borut)).toEqual(borutBefore);
      expect((await j.pull(borut, ana.crawlId)).crawl.status).toBe('unavailable');
    });

    const removedByAna = (ana: Admin, device: SignedIn) => j.removed(ana, ana.crawlId, device);

    it('the last member deletes their data and only a removed person is left: the crawl is deleted', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      await removedByAna(ana, borut);
      await removedByAna(ana, cene);
      const borutBefore = await j.personFeed(borut);

      expect((await j.deleteMe(ana)).status).toBe(204);

      expect(await exists('crawls', ana.crawlId)).toBe(false);
      expect(await ds.query('SELECT 1 FROM crawl_past_members')).toEqual([]);
      expect(await j.personFeed(borut)).toEqual(borutBefore);
    });

    it('an ended crawl whose last reader deletes their data is deleted, a removed person’s row or not', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      await removedByAna(ana, borut);
      await left(cene, ana.crawlId);
      await left(ana, ana.crawlId);
      expect((await crawlRow(ana.crawlId))!.ended_at).not.toBeNull();

      expect((await j.deleteMe(cene)).status).toBe(204);
      expect(await exists('crawls', ana.crawlId)).toBe(true);
      expect((await j.deleteMe(ana)).status).toBe(204);
      expect(await exists('crawls', ana.crawlId)).toBe(false);
      expect((await j.deleteMe(borut)).status).toBe(204);
    });

    it('a removed person deletes their data: their row goes, and the crawl stays for those who can read it', async () => {
      const { ana, borut, cene } = await crawlOfThree();
      await removedByAna(ana, borut);
      await left(cene, ana.crawlId);
      await left(ana, ana.crawlId);
      const before = await j.crawlFeed(ana.crawlId);

      expect((await j.deleteMe(borut)).status).toBe(204);

      expect(await exists('crawls', ana.crawlId)).toBe(true);
      expect((await past(ana.crawlId)).map((row) => row.person_id).sort()).toEqual(
        [ana.personId, cene.personId].sort(),
      );
      expect(await j.crawlFeed(ana.crawlId)).toEqual(
        withoutNameOf(before, borut.personId, 'Borut'),
      );
    });

    it('a member with a row of an earlier leaving beside their own reads everything, and can leave', async () => {
      // What an API of the version before leaves behind when it lets someone back in.
      const { ana, borut } = await crawlOfThree();
      await ds.query(
        `INSERT INTO crawl_past_members (crawl_id, person_id, how, at, feed_seq_at)
         VALUES ($1, $2, 'left', $3, 2)`,
        [ana.crawlId, borut.personId, clock.now()],
      );
      const all = (await j.crawlFeed(ana.crawlId)).length;

      expect((await page(borut, ana.crawlId)).position).toBe(all);
      expect((await j.leave(borut, ana.crawlId)).status).toBe(200);
      expect((await page(borut, ana.crawlId)).position).toBe(all + 1);
      expect(await past(ana.crawlId)).toHaveLength(1);
    });

    /** What an API of the version before leaves behind when it lets someone back in. */
    const staleLeaving = (crawlId: string, device: SignedIn) =>
      ds.query(
        `INSERT INTO crawl_past_members (crawl_id, person_id, how, at, feed_seq_at)
         VALUES ($1, $2, 'left', $3, 2)`,
        [crawlId, device.personId, clock.now()],
      );

    it('the end tells a member with such a row once, as a member', async () => {
      const { ana, borut } = await crawlOfThree();
      await staleLeaving(ana.crawlId, borut);
      const before = (await j.personFeed(borut)).length;

      expect((await j.end(ana, ana.crawlId)).status).toBe(200);

      const told = (await j.personFeed(borut)).slice(before);
      expect(told).toHaveLength(1);
      expect(told[0]).toMatchObject({ kind: 'crawl', record: { leftAt: null } });
      expect(told[0]!.record!.endedAt).not.toBeNull();
    });

    it('the only member with such a row deletes their data: the crawl goes, as with no row', async () => {
      const ana = await j.adminWithCrawl();
      await staleLeaving(ana.crawlId, ana);

      expect((await j.deleteMe(ana)).status).toBe(204);

      expect(await exists('crawls', ana.crawlId)).toBe(false);
    });

    it('a stranger’s leave of an ended crawl is 404, as of one that is on', async () => {
      const { ana } = await crawlOfThree();
      const stranger = await j.person('Stranger');
      expect((await j.end(ana, ana.crawlId)).status).toBe(200);

      const res = await j.leave(stranger, ana.crawlId);
      expect(res.status).toBe(404);
      expect(res.body).toEqual(NOT_FOUND);
    });
  });
});
