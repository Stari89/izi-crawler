import type { INestApplication } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import {
  type Admin,
  type Change,
  type SignedIn,
  expectGapless,
  joining,
  withoutNameOf,
} from './support/joining.js';

/**
 * "Delete my data" and what the person checked in: the check-ins stay in the crawl under nobody's
 * name. The stops, their times and their places are the crawl's; who made them goes, from the
 * rows, from every record the feed already holds and from the devices that had it.
 */
describe('DELETE /me, and what the person checked in', () => {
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

  const exists = async (table: string, id: string) =>
    (await ds.query(`SELECT 1 FROM ${table} WHERE id = $1`, [id])).length > 0;
  const count = async (table: string) =>
    Number((await ds.query(`SELECT count(*) AS n FROM ${table}`))[0].n);

  async function member(admin: Admin, name: string): Promise<SignedIn> {
    const device = await j.person(name);
    clock.advance(30);
    await j.letIn(admin, device);
    return device;
  }
  async function deleted(device: SignedIn): Promise<void> {
    const res = await j.deleteMe(device);
    if (res.status !== 204) throw new Error(`delete: ${res.status} ${JSON.stringify(res.body)}`);
  }

  /** The feed as the deletion leaves what it held: the person's check-ins are nobody's. */
  const withoutCheckInsOf = (feed: Change[], personId: string): Change[] =>
    feed.map((change) =>
      change.kind === 'check-in' && change.record?.personId === personId
        ? { ...change, record: { ...change.record, personId: null, name: null } }
        : change,
    );
  /** The whole of it: their name is in no record, and no check-in is theirs. */
  const forgotten = (feed: Change[], personId: string, name: string): Change[] =>
    withoutNameOf(withoutCheckInsOf(feed, personId), personId, name);
  /**
   * Nothing in the feed says what the person did: their name is nowhere, and their ID only where
   * a `member` record of theirs once stood (that is how the feed says who went).
   */
  function expectForgotten(feed: Change[], personId: string, name: string): void {
    expect(JSON.stringify(feed)).not.toContain(name);
    for (const change of feed) {
      if (change.kind !== 'member') expect(JSON.stringify(change)).not.toContain(personId);
    }
  }

  /**
   * Ana's crawl with Borut and Cene. Ana checks in at Mara; Borut adds himself there, then moves
   * the crew to a place he makes (Klet); Cene adds himself there.
   */
  async function aNight() {
    const ana = await j.adminWithCrawl('Ana');
    const borut = await member(ana, 'Borut Unique');
    const cene = await member(ana, 'Cene');
    clock.advance(30);
    const atMara = await j.checkedIn(ana, ana.crawlId, { name: 'Mara', lat: 46, lng: 14 });
    clock.advance(30);
    const borutAtMara = await j.checkedIn(
      borut,
      ana.crawlId,
      atMara.place as Record<string, unknown>,
    );
    clock.advance(30);
    const borutAtKlet = await j.checkedIn(borut, ana.crawlId, { name: 'Klet' });
    clock.advance(30);
    const ceneAtKlet = await j.checkedIn(
      cene,
      ana.crawlId,
      borutAtKlet.place as Record<string, unknown>,
    );
    clock.advance(30);
    return { ana, borut, cene, atMara, borutAtMara, borutAtKlet, ceneAtKlet };
  }

  it('a member’s check-ins stay under nobody’s name: the rows, the feed’s older records, and each written again', async () => {
    const { ana, borut, cene, atMara, borutAtMara, borutAtKlet, ceneAtKlet } = await aNight();
    const before = await j.crawlFeed(ana.crawlId);
    const rowsBefore = await j.checkInRows(ana.crawlId);
    const placesBefore = await j.placeRows(ana.crawlId);
    const persons = [await j.personFeed(ana), await j.personFeed(cene)];

    await deleted(borut);

    // Every check-in is still there, at its place and its time.
    expect(await j.checkInRows(ana.crawlId)).toEqual(
      rowsBefore.map((row) =>
        row.person_id === borut.personId ? { ...row, person_id: null, person_name: null } : row,
      ),
    );
    expect(rowsBefore.filter((row) => row.person_id === borut.personId)).toHaveLength(2);
    // The places stay; the one Borut made no longer says who made it.
    expect(await j.placeRows(ana.crawlId)).toEqual(
      placesBefore.map((row) =>
        row.created_by === borut.personId ? { ...row, created_by: null } : row,
      ),
    );
    expect(placesBefore.map((row) => row.created_by)).toEqual([ana.personId, borut.personId]);

    const feed = await j.crawlFeed(ana.crawlId);
    // What the feed held keeps its numbers and loses him, and nothing else.
    expect(feed.slice(0, before.length)).toEqual(forgotten(before, borut.personId, 'Borut Unique'));
    // Appended: each of his check-ins once more, in the order they happened, then his going.
    const nobody = { personId: null, name: null };
    expect(feed.slice(before.length)).toMatchObject([
      { kind: 'check-in', record_id: borutAtMara.checkInId, record: nobody },
      { kind: 'check-in', record_id: borutAtKlet.checkInId, record: nobody },
      { kind: 'member', record_id: borut.personId, record: null },
    ]);
    expect(feed.slice(before.length)[1]!.record).toEqual({
      ...before.findLast((change) => change.record_id === borutAtKlet.checkInId)!.record,
      ...nobody,
    });
    expectGapless(feed);
    // The others' check-ins are as they were.
    for (const theirs of [atMara, ceneAtKlet]) {
      const records = feed.filter((change) => change.record_id === theirs.checkInId);
      expect(records).toHaveLength(1);
      expect(records[0]!.record!.personId).not.toBeNull();
    }
    // Nothing anyone can read holds him any more.
    expect((await j.pull(ana, ana.crawlId, 0)).text).not.toContain('Borut Unique');
    expectForgotten(feed, borut.personId, 'Borut Unique');
    // The crawl's feed only: nobody's own feed is written.
    expect([await j.personFeed(ana), await j.personFeed(cene)]).toEqual(persons);
  });

  it('a check-in that was undone since loses the name in the feed too, and in its row, and is not written again', async () => {
    const { ana, borut, borutAtMara } = await aNight();
    expect((await j.undo(borut, ana.crawlId, borutAtMara.checkInId)).status).toBe(200);
    const before = await j.crawlFeed(ana.crawlId);
    expect(before.at(-1)).toMatchObject({ record_id: borutAtMara.checkInId, record: null });

    await deleted(borut);

    const feed = await j.crawlFeed(ana.crawlId);
    expect(feed.slice(0, before.length)).toEqual(forgotten(before, borut.personId, 'Borut Unique'));
    expect(feed.slice(before.length).map((change) => [change.kind, change.record_id])).toEqual([
      ['check-in', expect.not.stringMatching(borutAtMara.checkInId)],
      ['member', borut.personId],
    ]);
    expectForgotten(feed, borut.personId, 'Borut Unique');
    // The undone row stays (its ID stays taken), and is nobody's like the others.
    const rows: { id: string; person_id: string | null; person_name: string | null }[] =
      await ds.query(
        'SELECT id, person_id, person_name FROM check_ins WHERE undone_at IS NOT NULL',
      );
    expect(rows).toEqual([{ id: borutAtMara.checkInId, person_id: null, person_name: null }]);
    expect(JSON.stringify(await ds.query('SELECT * FROM check_ins'))).not.toContain('Borut Unique');
    expect(JSON.stringify(await ds.query('SELECT * FROM check_ins'))).not.toContain(borut.personId);
  });

  it('a person whose check-ins were all undone: the rows and the records are nobody’s, and nothing is written again', async () => {
    const { ana, borut, borutAtMara, borutAtKlet } = await aNight();
    for (const one of [borutAtMara, borutAtKlet]) {
      expect((await j.undo(ana, ana.crawlId, one.checkInId)).status).toBe(200);
    }
    const before = await j.crawlFeed(ana.crawlId);

    await deleted(borut);

    const feed = await j.crawlFeed(ana.crawlId);
    expect(feed.slice(before.length).map((change) => change.kind)).toEqual(['member']);
    expectForgotten(feed, borut.personId, 'Borut Unique');
    expect(JSON.stringify(await ds.query('SELECT * FROM check_ins'))).not.toContain(borut.personId);
  });

  it('a stop whose venue was changed: every record of it, before and after, loses the person', async () => {
    const { ana, borut, borutAtMara, borutAtKlet } = await aNight();
    expect((await j.changeVenue(borut, ana.crawlId, borutAtKlet.checkInId)).status).toBe(200);
    const before = await j.crawlFeed(ana.crawlId);

    await deleted(borut);

    const feed = await j.crawlFeed(ana.crawlId);
    expect(feed.slice(0, before.length)).toEqual(forgotten(before, borut.personId, 'Borut Unique'));
    expectForgotten(feed, borut.personId, 'Borut Unique');
    // What is written again is his two check-ins and nobody else's, each at the place it is at
    // now: the one at Klet at the place the stop was moved to.
    const appended = feed.slice(before.length).filter((change) => change.kind === 'check-in');
    const moved = (await j.placeRows(ana.crawlId)).at(-1)!.id;
    const at = Object.fromEntries(
      appended.map((change) => [change.record_id, change.record!.placeId]),
    );
    expect(appended).toHaveLength(2);
    expect(at).toEqual({
      [borutAtMara.checkInId]: (borutAtMara.place as { id: string }).id,
      [borutAtKlet.checkInId]: moved,
    });
    expect(appended.every((change) => change.record!.personId === null)).toBe(true);
    // The place he made by changing the venue no longer says who made it.
    expect(await ds.query('SELECT 1 FROM crawl_places WHERE created_by IS NOT NULL')).toHaveLength(
      1,
    );
  });

  it('only the records that name the person lose it, whatever check-in ID they carry', async () => {
    const { ana, borut, cene, borutAtMara } = await aNight();
    // An undo keeps the row, so an ID is never free again. The blanking does not lean on that:
    // here the row is deleted by hand, and Cene's changed app makes a check-in with the same ID.
    await ds.query('DELETE FROM check_ins WHERE id = $1', [borutAtMara.checkInId]);
    await j.checkedIn(cene, ana.crawlId, { name: 'Bar' }, { checkInId: borutAtMara.checkInId });

    await deleted(borut);

    const records = (await j.crawlFeed(ana.crawlId)).filter(
      (change) => change.record_id === borutAtMara.checkInId,
    );
    expect(records.map((change) => change.record!.personId)).toEqual([null, cene.personId]);
    expect(records.map((change) => change.record!.name)).toEqual([null, 'Cene']);
  });

  it('in a crawl that has ended, too', async () => {
    const { ana, borut, borutAtMara, borutAtKlet } = await aNight();
    expect((await j.end(ana, ana.crawlId)).status).toBe(200);
    const before = await j.crawlFeed(ana.crawlId);

    await deleted(borut);

    const feed = await j.crawlFeed(ana.crawlId);
    expect(feed.slice(before.length)).toMatchObject([
      { kind: 'check-in', record_id: borutAtMara.checkInId, record: { personId: null } },
      { kind: 'check-in', record_id: borutAtKlet.checkInId, record: { personId: null } },
      { kind: 'member', record_id: borut.personId, record: null },
    ]);
    expectForgotten(feed, borut.personId, 'Borut Unique');
    expect((await j.checkInRows(ana.crawlId)).map((row) => row.person_name)).toEqual([
      'Ana',
      null,
      null,
      'Cene',
    ]);
    expectGapless(feed);
  });

  it('of someone who left, and of someone who was removed', async () => {
    for (const how of ['left', 'removed'] as const) {
      await ds.query('TRUNCATE persons, crawls CASCADE');
      const { ana, borut, borutAtMara, borutAtKlet } = await aNight();
      if (how === 'left') expect((await j.leave(borut, ana.crawlId)).status).toBe(200);
      else await j.removed(ana, ana.crawlId, borut);
      const before = await j.crawlFeed(ana.crawlId);

      await deleted(borut);

      const feed = await j.crawlFeed(ana.crawlId);
      expect(feed.slice(0, before.length)).toEqual(
        forgotten(before, borut.personId, 'Borut Unique'),
      );
      // They were no member any more: only the check-ins are written.
      expect(feed.slice(before.length)).toMatchObject([
        { kind: 'check-in', record_id: borutAtMara.checkInId, record: { personId: null } },
        { kind: 'check-in', record_id: borutAtKlet.checkInId, record: { name: null } },
      ]);
      expectForgotten(feed, borut.personId, 'Borut Unique');
      expect(await j.checkInRows(ana.crawlId)).toHaveLength(4);
      expectGapless(feed);
    }
  });

  it('a crawl the person is tied to by a check-in alone is still found', async () => {
    const { ana, borut } = await aNight();
    await j.removed(ana, ana.crawlId, borut);
    // No row says he was ever in it: only his check-ins do.
    await ds.query('DELETE FROM crawl_past_members WHERE person_id = $1', [borut.personId]);
    await ds.query('DELETE FROM person_changes WHERE person_id = $1', [borut.personId]);

    await deleted(borut);

    const checkIns = (await j.crawlFeed(ana.crawlId)).filter((one) => one.kind === 'check-in');
    expect(checkIns.length).toBeGreaterThan(4);
    expect(JSON.stringify(checkIns)).not.toContain(borut.personId);
    expect(JSON.stringify(checkIns)).not.toContain('Borut Unique');
    expect((await j.checkInRows(ana.crawlId)).map((row) => row.person_id)).not.toContain(
      borut.personId,
    );
  });

  it('the starter’s check-ins stay when she deletes her data, and the crawl goes on', async () => {
    const { ana, borut, atMara } = await aNight();
    const before = (await j.crawlFeed(ana.crawlId)).length;

    await deleted(ana);

    expect((await j.crawlFeed(ana.crawlId)).slice(before)).toMatchObject([
      { kind: 'check-in', record_id: atMara.checkInId, record: { personId: null, name: null } },
      { kind: 'member', record_id: ana.personId, record: null },
      { kind: 'member', record_id: borut.personId, record: { isAdmin: true } },
      { kind: 'crawl-details', record: { startedByName: null } },
    ]);
    expect(await j.checkInRows(ana.crawlId)).toHaveLength(4);
    // The crew still checks in at the place she made.
    await j.checkedIn(borut, ana.crawlId, atMara.place as Record<string, unknown>);
  });

  it('the last member’s deletion ends a crawl others had left: its check-ins stay for them', async () => {
    const ana = await j.adminWithCrawl('Ana Unique');
    const borut = await member(ana, 'Borut');
    const made = await j.checkedIn(ana, ana.crawlId);
    await j.checkedIn(borut, ana.crawlId, made.place as Record<string, unknown>);
    expect((await j.leave(borut, ana.crawlId)).status).toBe(200);
    const before = (await j.crawlFeed(ana.crawlId)).length;

    await deleted(ana);

    const feed = await j.crawlFeed(ana.crawlId);
    expect(feed.slice(before).map((change) => change.kind)).toEqual([
      'check-in',
      'member',
      'crawl',
      'crawl-details',
    ]);
    // He reads all of it now, and none of it names her.
    const all = await j.pull(borut, ana.crawlId, 0);
    expect(all.crawl).toMatchObject({ status: 'ok', position: feed.length });
    // (His own feed still has her name on the card of his request: #111.)
    const sent = (all.crawl as unknown as { changes: { kind: string }[] }).changes;
    expect(JSON.stringify(sent)).not.toContain('Ana Unique');
    for (const change of sent) {
      if (change.kind !== 'member') expect(JSON.stringify(change)).not.toContain(ana.personId);
    }
    expect(await j.checkInRows(ana.crawlId)).toHaveLength(2);
  });

  it('a crawl that is deleted with its last reader takes its places and check-ins with it', async () => {
    const ana = await j.adminWithCrawl('Ana');
    const made = await j.checkedIn(ana, ana.crawlId, { lat: 46, lng: 14, accuracyM: 5 });
    await j.checkedIn(ana, ana.crawlId);
    await j.checkedIn(ana, ana.crawlId, made.place as Record<string, unknown>);
    expect([await count('crawl_places'), await count('check_ins')]).toEqual([2, 3]);

    await deleted(ana);

    expect(await exists('crawls', ana.crawlId)).toBe(false);
    expect([await count('crawl_places'), await count('check_ins')]).toEqual([0, 0]);
    expect(await count('crawl_changes')).toBe(0);
  });

  it('the same for an ended crawl, and for one only a removed person was left in', async () => {
    const ana = await j.adminWithCrawl('Ana');
    const borut = await member(ana, 'Borut');
    await j.checkedIn(borut, ana.crawlId);
    await j.removed(ana, ana.crawlId, borut);
    await j.checkedIn(ana, ana.crawlId);
    expect((await j.end(ana, ana.crawlId)).status).toBe(200);

    await deleted(ana);

    expect(await exists('crawls', ana.crawlId)).toBe(false);
    expect([await count('crawl_places'), await count('check_ins')]).toEqual([0, 0]);
    // The removed one's deletion then finds nothing to do, and works.
    await deleted(borut);
  });
});
