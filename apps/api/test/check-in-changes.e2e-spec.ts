import {
  CHECK_INS_MAX_PER_CRAWL,
  REFUSALS,
  VENUE_CHANGE_RECORDS_MAX_PER_CRAWL,
} from '@izi-crawler/shared';
import type { INestApplication } from '@nestjs/common';
import request, { type Response } from 'supertest';
import type { DataSource } from 'typeorm';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import { uuidV7 } from './support/device.js';
import { type Admin, type SignedIn, expectGapless, joining } from './support/joining.js';

/**
 * The two calls on a check-in that was made: undoing it, and changing the venue of the stop it
 * is in. Who may, in what order the refusals come, what each writes (to the crawl's feed only),
 * and what a refusal leaves behind, which is nothing.
 */
describe('undoing a check-in and changing a venue', () => {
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

  const NOT_FOUND = { statusCode: 404, code: 'crawl_not_found', message: 'No such crawl' };
  const ENDED = { statusCode: 409, code: 'crawl_ended', message: 'The crawl has ended' };
  const GONE = {
    statusCode: 409,
    code: 'check_in_gone',
    message: 'This check-in is not there any more',
  };
  const notYours = (res: Response) => {
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ statusCode: 403, code: 'not_yours' });
  };
  const done = (res: Response) => {
    if (res.status !== 200) throw new Error(`${res.status} ${JSON.stringify(res.body)}`);
    expect(res.body).toEqual({});
  };

  type CheckedIn = { checkInId: string; place: Record<string, unknown> & { id: string } };
  async function checkedIn(
    device: SignedIn,
    crawlId: string,
    place: Record<string, unknown> = {},
    more: Record<string, unknown> = {},
  ): Promise<CheckedIn> {
    clock.advance(60);
    return (await j.checkedIn(device, crawlId, place, more)) as unknown as CheckedIn;
  }
  async function member(admin: Admin, name: string): Promise<SignedIn> {
    const device = await j.person(name);
    clock.advance(60);
    await j.letIn(admin, device);
    return device;
  }
  /** Everything a call could have written to, to show that a refusal wrote nothing. */
  const everything = async (crawlId: string, ...devices: SignedIn[]) => ({
    feed: await j.crawlFeed(crawlId),
    persons: await Promise.all(devices.map((device) => j.personFeed(device))),
    checkIns: await ds.query('SELECT * FROM check_ins ORDER BY id'),
    places: await ds.query('SELECT * FROM crawl_places ORDER BY id'),
    counted: await ds.query('SELECT id, venue_change_records FROM crawls ORDER BY id'),
  });
  const venueRecords = async (crawlId: string) =>
    (await ds.query('SELECT venue_change_records FROM crawls WHERE id = $1', [crawlId]))[0]
      .venue_change_records as number;
  const kinds = (feed: { kind: string; record: unknown }[]) =>
    feed.map((change) => (change.record ? change.kind : `${change.kind} gone`));

  /**
   * Dora's crawl (she is its admin) with Ana, Borut and Cene as plain members, who check in at
   * "Pri Mari" in that order, a minute apart: one stop of three, Ana its first.
   */
  async function aStopOfThree() {
    const dora = await j.adminWithCrawl('Dora');
    const ana = await member(dora, 'Ana');
    const borut = await member(dora, 'Borut');
    const cene = await member(dora, 'Cene');
    const crawlId = dora.crawlId;
    const anas = await checkedIn(ana, crawlId, {
      name: 'Pri Mari',
      lat: 46.05,
      lng: 14.5,
      accuracyM: 8,
    });
    const boruts = await checkedIn(borut, crawlId, anas.place);
    const cenes = await checkedIn(cene, crawlId, anas.place);
    clock.advance(60);
    return { dora, ana, borut, cene, crawlId, anas, boruts, cenes, mara: anas.place.id };
  }

  describe('undo', () => {
    it('needs a token', async () => {
      const { crawlId, anas } = await aStopOfThree();
      const res = await request(app.getHttpServer()).post(
        `/crawls/${crawlId}/check-ins/${anas.checkInId}/undo`,
      );
      expect(res.status).toBe(401);
    });

    it('by its maker: the row stays, marked; one gone in the crawl’s feed and nothing else', async () => {
      const { dora, ana, borut, cene, crawlId, boruts, mara } = await aStopOfThree();
      const before = await everything(crawlId, dora, ana, borut, cene);
      const rows = await j.checkInRows(crawlId);

      done(await j.undo(borut, crawlId, boruts.checkInId));

      const after = await everything(crawlId, dora, ana, borut, cene);
      expect(after.persons).toEqual(before.persons);
      expect(after.places).toEqual(before.places);
      expect(after.counted).toEqual(before.counted);
      expect(after.feed.slice(0, before.feed.length)).toEqual(before.feed);
      expect(after.feed.slice(before.feed.length)).toEqual([
        {
          seq: String(before.feed.length + 1),
          kind: 'check-in',
          record_id: boruts.checkInId,
          record: null,
        },
      ]);
      expectGapless(after.feed);
      // The row is as it was, but for the mark.
      expect(await j.checkInRows(crawlId)).toEqual(rows);
      expect(await j.undoneRows(crawlId)).toEqual([
        { id: boruts.checkInId, undone_at: clock.now() },
      ]);
      expect(await j.stops(crawlId)).toEqual([{ place: 'Pri Mari', by: ['Ana', 'Cene'] }]);
      expect(mara).toBe(after.places[0].id);
    });

    it('by an admin, of anyone’s; a plain member cannot undo someone else’s', async () => {
      const { dora, ana, borut, cene, crawlId, anas, boruts, cenes } = await aStopOfThree();
      const before = await everything(crawlId, dora, ana, borut, cene);

      notYours(await j.undo(borut, crawlId, anas.checkInId));
      notYours(await j.undo(ana, crawlId, cenes.checkInId));
      expect(await everything(crawlId, dora, ana, borut, cene)).toEqual(before);

      done(await j.undo(dora, crawlId, boruts.checkInId));
      expect((await j.undoneRows(crawlId)).map((row) => row.id)).toEqual([boruts.checkInId]);
    });

    it('a stop of three: the first, then the last, then the only one left', async () => {
      const { dora, ana, cene, borut, crawlId, anas, boruts, cenes } = await aStopOfThree();
      await checkedIn(dora, crawlId, { name: 'Klet' });
      expect(await j.stops(crawlId)).toEqual([
        { place: 'Pri Mari', by: ['Ana', 'Borut', 'Cene'] },
        { place: 'Klet', by: ['Dora'] },
      ]);

      // The first: the stop goes on with the next one as its first.
      done(await j.undo(ana, crawlId, anas.checkInId));
      expect(await j.stops(crawlId)).toEqual([
        { place: 'Pri Mari', by: ['Borut', 'Cene'] },
        { place: 'Klet', by: ['Dora'] },
      ]);
      // The last.
      done(await j.undo(cene, crawlId, cenes.checkInId));
      expect(await j.stops(crawlId)).toEqual([
        { place: 'Pri Mari', by: ['Borut'] },
        { place: 'Klet', by: ['Dora'] },
      ]);
      // The only one left: a stop with no check-in is not a stop. Its place stays.
      done(await j.undo(borut, crawlId, boruts.checkInId));
      expect(await j.stops(crawlId)).toEqual([{ place: 'Klet', by: ['Dora'] }]);
      expect((await j.placeRows(crawlId)).map((place) => place.name)).toEqual(['Pri Mari', 'Klet']);
      expect(kinds(await j.crawlFeed(crawlId)).slice(-3)).toEqual([
        'check-in gone',
        'check-in gone',
        'check-in gone',
      ]);
    });

    it('a middle one: the two around it stay one stop', async () => {
      const { borut, crawlId, boruts } = await aStopOfThree();
      done(await j.undo(borut, crawlId, boruts.checkInId));
      expect(await j.stops(crawlId)).toEqual([{ place: 'Pri Mari', by: ['Ana', 'Cene'] }]);
    });

    it('a stop between two visits to one place: undone, the two visits are one stop', async () => {
      const { dora, ana, crawlId, mara } = await aStopOfThree();
      const klet = await checkedIn(dora, crawlId, { name: 'Klet' });
      await checkedIn(ana, crawlId, { id: mara });
      expect((await j.stops(crawlId)).map((stop) => stop.place)).toEqual([
        'Pri Mari',
        'Klet',
        'Pri Mari',
      ]);

      done(await j.undo(dora, crawlId, klet.checkInId));

      expect(await j.stops(crawlId)).toEqual([
        { place: 'Pri Mari', by: ['Ana', 'Borut', 'Cene', 'Ana'] },
      ]);
    });

    it('sent twice: the second is check_in_gone and writes nothing, for the maker and for an admin', async () => {
      const { dora, borut, crawlId, boruts } = await aStopOfThree();
      done(await j.undo(borut, crawlId, boruts.checkInId));
      const before = await everything(crawlId, dora, borut);
      clock.advance(60);

      for (const caller of [borut, dora]) {
        const res = await j.undo(caller, crawlId, boruts.checkInId);
        expect(res.status).toBe(409);
        expect(res.body).toEqual(GONE);
      }
      expect(await everything(crawlId, dora, borut)).toEqual(before);
    });

    it('IDs typed in capitals, the crawl’s and the check-in’s, are the same check-in', async () => {
      const { borut, crawlId, boruts } = await aStopOfThree();
      done(await j.undo(borut, crawlId.toUpperCase(), boruts.checkInId.toUpperCase()));
      expect((await j.crawlFeed(crawlId)).at(-1)).toMatchObject({
        kind: 'check-in',
        record_id: boruts.checkInId,
        record: null,
      });
    });

    it('a check-in of nobody (its maker deleted their data): an admin only', async () => {
      const { dora, ana, borut, crawlId } = await aStopOfThree();
      expect((await j.deleteMe(borut)).status).toBe(204);
      const nobodys = (await j.checkInRows(crawlId)).find((row) => row.person_id === null)!;

      notYours(await j.undo(ana, crawlId, nobodys.id));
      done(await j.undo(dora, crawlId, nobodys.id));
      expect(await j.stops(crawlId)).toEqual([{ place: 'Pri Mari', by: ['Ana', 'Cene'] }]);
    });

    it('a maker who left and was let back in may undo what they made before', async () => {
      const { dora, borut, crawlId, boruts } = await aStopOfThree();
      expect((await j.leave(borut, crawlId)).status).toBe(200);
      expect((await j.undo(borut, crawlId, boruts.checkInId)).body).toEqual(NOT_FOUND);
      await j.letIn(dora, borut);

      done(await j.undo(borut, crawlId, boruts.checkInId));
    });

    describe('the ID of an undone check-in stays taken', () => {
      const refused = (action: { id: string }, code: keyof typeof REFUSALS) => ({
        results: [{ id: action.id, status: 'refused', code, reason: REFUSALS[code] }],
      });

      it('a check-in sent with it is refused as with any ID in use: by its maker, by another member, into another crawl', async () => {
        const { ana, borut, crawlId, boruts } = await aStopOfThree();
        const eva = await j.adminWithCrawl('Eva');
        done(await j.undo(borut, crawlId, boruts.checkInId));
        const before = await everything(crawlId, ana, borut, eva);

        for (const [device, into] of [
          [borut, crawlId],
          [ana, crawlId],
          [eva, eva.crawlId],
        ] as const) {
          const action = j.checkInAction(into, {}, { checkInId: boruts.checkInId });
          expect((await j.push(device, [action])).body).toEqual(refused(action, 'invalid_action'));
        }
        expect(await everything(crawlId, ana, borut, eva)).toEqual(before);
      });

      it('someone who left, and someone who was removed, get the answer they got before the undo', async () => {
        const { dora, ana, borut, cene, crawlId, boruts, cenes } = await aStopOfThree();
        const leftAt = clock.now();
        expect((await j.leave(borut, crawlId)).status).toBe(200);
        await j.removed(dora, crawlId, cene);
        const eva = await j.adminWithCrawl('Eva');
        const earlier = new Date(leftAt.getTime() - 30_000).toISOString();
        // Each asks with a known ID of the crawl: into the crawl (the leaver may, for a time
        // before they left) and into a crawl of another person they could have made themselves.
        const asks = async () => {
          const answers: unknown[] = [];
          for (const id of [boruts.checkInId, cenes.checkInId]) {
            for (const [device, into] of [
              [borut, crawlId],
              [cene, crawlId],
              [eva, eva.crawlId],
            ] as const) {
              const action = j.checkInAction(into, {}, { checkInId: id, happenedAt: earlier });
              const res = await j.push(device, [action]);
              answers.push({ ...res.body.results[0], id: null });
            }
          }
          return answers;
        };
        const before = await asks();
        const code = (answer: unknown) => (answer as { code?: string }).code;
        expect(before.map(code)).toEqual([
          'invalid_action',
          'not_in_crawl',
          'invalid_action',
          'invalid_action',
          'not_in_crawl',
          'invalid_action',
        ]);

        done(await j.undo(dora, crawlId, boruts.checkInId));
        done(await j.undo(ana, crawlId, (await j.checkInRows(crawlId))[0]!.id));
        done(await j.undo(dora, crawlId, cenes.checkInId));

        expect(await asks()).toEqual(before);
        expect(await j.stops(crawlId)).toEqual([]);
      });
    });

    it('the cap counts the undone ones: a check-in made and undone does not make room', async () => {
      const dora = await j.adminWithCrawl('Dora');
      const first = await checkedIn(dora, dora.crawlId);
      const have = (await j.checkInRows(dora.crawlId)).length;
      await ds.query(
        `INSERT INTO check_ins (id, crawl_id, place_id, happened_at, received_at)
         SELECT gen_random_uuid(), $1, $2, $3, $3 FROM generate_series(1, $4)`,
        [dora.crawlId, first.place.id, clock.now(), CHECK_INS_MAX_PER_CRAWL - have - 1],
      );
      // One below the cap: the last one fits, and is undone.
      const last = await checkedIn(dora, dora.crawlId);
      done(await j.undo(dora, dora.crawlId, last.checkInId));
      done(await j.undo(dora, dora.crawlId, first.checkInId));
      const before = await j.crawlFeed(dora.crawlId);

      const action = j.checkInAction(dora.crawlId);
      expect((await j.push(dora, [action])).body).toEqual({
        results: [
          { id: action.id, status: 'refused', code: 'crawl_full', reason: REFUSALS.crawl_full },
        ],
      });
      // An undone ID in the full crawl is answered as any ID in use, never as "full": that
      // would say it is no longer a check-in.
      const undone = j.checkInAction(dora.crawlId, {}, { checkInId: last.checkInId });
      expect((await j.push(dora, [undone])).body).toMatchObject({
        results: [{ status: 'refused', code: 'invalid_action' }],
      });
      expect(await j.crawlFeed(dora.crawlId)).toEqual(before);
    });
  });

  describe('change venue', () => {
    it('needs a token', async () => {
      const { crawlId, anas } = await aStopOfThree();
      const res = await request(app.getHttpServer())
        .post(`/crawls/${crawlId}/check-ins/${anas.checkInId}/change-venue`)
        .send({ place: { id: uuidV7(), name: 'X', lat: null, lng: null, accuracyM: null } });
      expect(res.status).toBe(401);
    });

    it('to a new place: the whole stop moves; the place keeps the old position, not the one sent', async () => {
      const { dora, ana, borut, cene, crawlId, anas, boruts, cenes, mara } = await aStopOfThree();
      const before = await everything(crawlId, dora, ana, borut, cene);
      const rows = await j.checkInRows(crawlId);
      const placeId = uuidV7();

      done(
        await j.changeVenue(ana, crawlId, anas.checkInId, {
          id: placeId,
          name: '  Pri Marici ',
          lat: 10,
          lng: 20,
          accuracyM: 500,
        }),
      );

      const after = await everything(crawlId, dora, ana, borut, cene);
      expect(after.persons).toEqual(before.persons);
      expect(await j.placeRows(crawlId)).toEqual([
        expect.objectContaining({ id: mara, name: 'Pri Mari' }),
        {
          id: placeId,
          name: 'Pri Marici',
          lat: 46.05,
          lng: 14.5,
          accuracy_m: 8,
          source: 'user',
          source_id: null,
          created_by: ana.personId,
          created_at: clock.now(),
          same_as: null,
          same_as_check_in_id: null,
        },
      ]);
      // Nothing of a check-in changes but its place.
      expect(await j.checkInRows(crawlId)).toEqual(
        rows.map((row) => ({ ...row, place_id: placeId })),
      );
      expect(after.feed.slice(0, before.feed.length)).toEqual(before.feed);
      const n = before.feed.length;
      const record = (row: (typeof rows)[number]) => ({
        id: row.id,
        crawlId,
        placeId,
        personId: row.person_id,
        name: row.person_name,
        happenedAt: row.happened_at.toISOString(),
      });
      expect(after.feed.slice(n)).toEqual([
        {
          seq: String(n + 1),
          kind: 'place',
          record_id: placeId,
          record: {
            id: placeId,
            crawlId,
            name: 'Pri Marici',
            lat: 46.05,
            lng: 14.5,
            source: 'user',
            sourceId: null,
            sameAs: null,
            sameAsCheckInId: null,
          },
        },
        ...rows.map((row, i) => ({
          seq: String(n + 2 + i),
          kind: 'check-in',
          record_id: row.id,
          record: record(row),
        })),
      ]);
      expect(rows.map((row) => row.id)).toEqual([
        anas.checkInId,
        boruts.checkInId,
        cenes.checkInId,
      ]);
      expectGapless(after.feed);
      expect(await venueRecords(crawlId)).toBe(4);
      expect(await j.stops(crawlId)).toEqual([
        { place: 'Pri Marici', by: ['Ana', 'Borut', 'Cene'] },
      ]);
    });

    it('a place with no position gives the new place none', async () => {
      const dora = await j.adminWithCrawl('Dora');
      const first = await checkedIn(dora, dora.crawlId, { name: 'Nowhere' });
      const placeId = uuidV7();
      done(
        await j.changeVenue(dora, dora.crawlId, first.checkInId, {
          id: placeId,
          lat: 1,
          lng: 2,
          accuracyM: 3,
        }),
      );
      expect((await j.placeRows(dora.crawlId)).at(-1)).toMatchObject({
        id: placeId,
        lat: null,
        lng: null,
        accuracy_m: null,
      });
    });

    it('to a place the crawl has: its row is used, the copy ignored, and two stops next to each other at it are one', async () => {
      const { dora, ana, crawlId, anas, mara } = await aStopOfThree();
      const klet = await checkedIn(dora, crawlId, { name: 'Klet', lat: 1, lng: 1 });
      const before = await j.crawlFeed(crawlId);
      const places = await j.placeRows(crawlId);

      done(
        await j.changeVenue(ana, crawlId, anas.checkInId, {
          id: klet.place.id.toUpperCase(),
          name: 'Another name',
          lat: 5,
          lng: 5,
        }),
      );

      expect(await j.placeRows(crawlId)).toEqual(places);
      expect(await j.stops(crawlId)).toEqual([
        { place: 'Klet', by: ['Ana', 'Borut', 'Cene', 'Dora'] },
      ]);
      const written = (await j.crawlFeed(crawlId)).slice(before.length);
      expect(kinds(written)).toEqual(['check-in', 'check-in', 'check-in']);
      for (const change of written) expect(change.record!.placeId).toBe(klet.place.id);
      expect(await venueRecords(crawlId)).toBe(3);
      expect((await j.checkInRows(crawlId)).some((row) => row.place_id === mara)).toBe(false);
    });

    it('to the place the stop has already: 200, and nothing is written', async () => {
      const { dora, ana, crawlId, anas, mara } = await aStopOfThree();
      const before = await everything(crawlId, dora, ana);

      done(await j.changeVenue(ana, crawlId, anas.checkInId, { id: mara, name: 'Other' }));
      done(await j.changeVenue(dora, crawlId, anas.checkInId, { id: mara.toUpperCase() }));

      expect(await everything(crawlId, dora, ana)).toEqual(before);
    });

    it('sent twice: the second changes nothing', async () => {
      const { dora, ana, crawlId, anas } = await aStopOfThree();
      const place = { id: uuidV7(), name: 'Klet' };
      done(await j.changeVenue(ana, crawlId, anas.checkInId, place));
      const before = await everything(crawlId, dora, ana);

      done(await j.changeVenue(ana, crawlId, anas.checkInId, place));

      expect(await everything(crawlId, dora, ana)).toEqual(before);
    });

    it('who may: whoever made the stop’s first check-in, and an admin; nobody else', async () => {
      const { dora, ana, borut, cene, crawlId, anas, boruts, cenes } = await aStopOfThree();
      const before = await everything(crawlId, dora, ana, borut, cene);

      // Borut and Cene checked in at the stop, but did not make it. Any of its check-ins names it.
      for (const id of [anas.checkInId, boruts.checkInId, cenes.checkInId]) {
        notYours(await j.changeVenue(borut, crawlId, id));
        notYours(await j.changeVenue(cene, crawlId, id));
      }
      expect(await everything(crawlId, dora, ana, borut, cene)).toEqual(before);

      // The first, naming the stop by the last check-in in it.
      done(await j.changeVenue(ana, crawlId, cenes.checkInId, { name: 'Klet' }));
      expect(await j.stops(crawlId)).toEqual([{ place: 'Klet', by: ['Ana', 'Borut', 'Cene'] }]);
      // An admin with no check-in anywhere.
      done(await j.changeVenue(dora, crawlId, boruts.checkInId, { name: 'Bar' }));
      expect(await j.stops(crawlId)).toEqual([{ place: 'Bar', by: ['Ana', 'Borut', 'Cene'] }]);
    });

    it('the first is the first now: once the stop’s first check-in is undone, the next maker may', async () => {
      const { ana, borut, crawlId, anas, boruts } = await aStopOfThree();
      notYours(await j.changeVenue(borut, crawlId, boruts.checkInId));
      done(await j.undo(ana, crawlId, anas.checkInId));

      done(await j.changeVenue(borut, crawlId, boruts.checkInId, { name: 'Klet' }));
      // Ana has no check-in in the stop any more; the undone one does not move and gives no right.
      notYours(await j.changeVenue(ana, crawlId, boruts.checkInId));
      expect(await j.stops(crawlId)).toEqual([{ place: 'Klet', by: ['Borut', 'Cene'] }]);
      const undone: { place_id: string }[] = await ds.query(
        'SELECT place_id FROM check_ins WHERE id = $1',
        [anas.checkInId],
      );
      expect(undone[0]!.place_id).toBe(anas.place.id);
    });

    it('a stop whose first check-in is nobody’s (its maker deleted their data): an admin only', async () => {
      const { dora, ana, borut, cene, crawlId, boruts } = await aStopOfThree();
      expect((await j.deleteMe(ana)).status).toBe(204);

      // Borut's is the first check-in that is somebody's; that gives him nothing.
      notYours(await j.changeVenue(borut, crawlId, boruts.checkInId));
      notYours(await j.changeVenue(cene, crawlId, boruts.checkInId));
      done(await j.changeVenue(dora, crawlId, boruts.checkInId, { name: 'Klet' }));
      expect(await j.stops(crawlId)).toEqual([{ place: 'Klet', by: [null, 'Borut', 'Cene'] }]);
    });

    it('IDs typed in capitals, the crawl’s, the check-in’s and the place’s, are the same rows', async () => {
      const { dora, ana, crawlId, anas } = await aStopOfThree();
      const klet = await checkedIn(dora, crawlId, { name: 'Klet' });
      const up = (id: string) => id.toUpperCase();

      done(await j.changeVenue(ana, up(crawlId), up(anas.checkInId), { id: up(klet.place.id) }));
      expect(await j.stops(crawlId)).toEqual([
        { place: 'Klet', by: ['Ana', 'Borut', 'Cene', 'Dora'] },
      ]);
      // A new place sent in capitals is written in the one spelling rows have.
      const bar = uuidV7();
      done(
        await j.changeVenue(dora, up(crawlId), up(anas.checkInId), { id: up(bar), name: 'Bar' }),
      );
      const written = (await j.crawlFeed(crawlId)).slice(-5);
      expect(written[0]).toMatchObject({ kind: 'place', record_id: bar, record: { id: bar } });
      for (const change of written.slice(1)) expect(change.record!.placeId).toBe(bar);
    });

    it('the stop is worked out with the merge marks followed, and only the check-ins at its own place move', async () => {
      // No call writes the mark yet (the same-place slice will); it is set by hand here.
      const dora = await j.adminWithCrawl('Dora');
      const ana = await member(dora, 'Ana');
      const borut = await member(dora, 'Borut');
      const crawlId = dora.crawlId;
      const anas = await checkedIn(ana, crawlId, { name: 'Pri Mari' });
      const boruts = await checkedIn(borut, crawlId, { name: 'Mara' });
      await ds.query('UPDATE crawl_places SET same_as = $2 WHERE id = $1', [
        boruts.place.id,
        anas.place.id,
      ]);

      // One stop, Ana its first: Borut's check-in at the merged place does not make him first.
      notYours(await j.changeVenue(borut, crawlId, boruts.checkInId));
      const before = (await j.crawlFeed(crawlId)).length;
      done(await j.changeVenue(ana, crawlId, boruts.checkInId, { name: 'Klet' }));

      const rows = await j.checkInRows(crawlId);
      const klet = (await j.placeRows(crawlId)).at(-1)!;
      expect(klet.name).toBe('Klet');
      expect(rows.map((row) => row.place_id)).toEqual([klet.id, boruts.place.id]);
      expect(kinds((await j.crawlFeed(crawlId)).slice(before))).toEqual(['place', 'check-in']);
      expect(await venueRecords(crawlId)).toBe(2);
    });

    it('a late check-in that lands first takes the right with it', async () => {
      const { ana, borut, crawlId, anas, mara } = await aStopOfThree();
      const anasTime = (await j.checkInRows(crawlId))[0]!.happened_at;
      const earlier = new Date(anasTime.getTime() - 10_000).toISOString();
      await j.checkedIn(borut, crawlId, { id: mara }, { happenedAt: earlier });

      notYours(await j.changeVenue(ana, crawlId, anas.checkInId));
      done(await j.changeVenue(borut, crawlId, anas.checkInId, { name: 'Klet' }));
      expect(await j.stops(crawlId)).toEqual([
        { place: 'Klet', by: ['Borut', 'Ana', 'Borut', 'Cene'] },
      ]);
    });

    it('only the stop moves: an earlier and a later visit to the same place stay where they were', async () => {
      const { dora, ana, borut, crawlId, mara } = await aStopOfThree();
      await checkedIn(dora, crawlId, { name: 'Klet' });
      const second = await checkedIn(borut, crawlId, { id: mara });
      await checkedIn(ana, crawlId, { id: mara });
      await checkedIn(dora, crawlId, { name: 'Bar' });
      await checkedIn(ana, crawlId, { id: mara });
      const before = (await j.crawlFeed(crawlId)).length;

      done(await j.changeVenue(borut, crawlId, second.checkInId, { name: 'Pri Marici' }));

      expect(await j.stops(crawlId)).toEqual([
        { place: 'Pri Mari', by: ['Ana', 'Borut', 'Cene'] },
        { place: 'Klet', by: ['Dora'] },
        { place: 'Pri Marici', by: ['Borut', 'Ana'] },
        { place: 'Bar', by: ['Dora'] },
        { place: 'Pri Mari', by: ['Ana'] },
      ]);
      expect(kinds((await j.crawlFeed(crawlId)).slice(before))).toEqual([
        'place',
        'check-in',
        'check-in',
      ]);
    });

    it('a place that another crawl has cannot be used: place_taken, and nothing is written', async () => {
      const { dora, ana, crawlId, anas } = await aStopOfThree();
      const eva = await j.adminWithCrawl('Eva');
      const theirs = await checkedIn(eva, eva.crawlId, { name: 'Elsewhere' });
      const before = await everything(crawlId, dora, ana, eva);

      for (const caller of [ana, dora]) {
        const res = await j.changeVenue(caller, crawlId, anas.checkInId, { id: theirs.place.id });
        expect(res.status).toBe(409);
        expect(res.body).toEqual({
          statusCode: 409,
          code: 'place_taken',
          message: 'This place cannot be used',
        });
      }
      expect(await everything(crawlId, dora, ana, eva)).toEqual(before);

      // The count of venue changes is each crawl's own: a move here leaves the other crawl's at 0.
      done(await j.changeVenue(ana, crawlId, anas.checkInId, { name: 'Klet' }));
      expect(await venueRecords(crawlId)).toBe(4);
      expect(await venueRecords(eva.crawlId)).toBe(0);
    });

    it('a crawl at its bound says so for any place ID, one another crawl has too: it is no way to ask whether an ID is in use', async () => {
      const { dora, ana, crawlId, anas } = await aStopOfThree();
      const eva = await j.adminWithCrawl('Eva');
      const theirs = await checkedIn(eva, eva.crawlId, { name: 'Elsewhere' });
      await ds.query('UPDATE crawls SET venue_change_records = $2 WHERE id = $1', [
        crawlId,
        VENUE_CHANGE_RECORDS_MAX_PER_CRAWL,
      ]);
      const before = await everything(crawlId, dora, ana, eva);

      const answers = new Set<string>();
      for (const caller of [ana, dora]) {
        for (const place of [{ id: theirs.place.id }, { id: uuidV7() }]) {
          const res = await j.changeVenue(caller, crawlId, anas.checkInId, place);
          expect(res.status).toBe(409);
          expect(res.body).toEqual({
            statusCode: 409,
            code: 'too_many_changes',
            message: 'The venues of this crawl were changed too many times',
          });
          answers.add(JSON.stringify(res.body));
        }
      }
      expect(answers.size).toBe(1);
      expect(await everything(crawlId, dora, ana, eva)).toEqual(before);
    });

    it('a crawl takes only so many records of venue changes: then too_many_changes, and checking in still works', async () => {
      const { dora, ana, crawlId, anas, mara } = await aStopOfThree();
      const klet = await checkedIn(dora, crawlId, { name: 'Klet' });
      // Three records below the bound: a move of the stop of three to a new place would be four.
      await ds.query('UPDATE crawls SET venue_change_records = $2 WHERE id = $1', [
        crawlId,
        VENUE_CHANGE_RECORDS_MAX_PER_CRAWL - 3,
      ]);
      const eva = await j.adminWithCrawl('Eva');
      const theirs = await checkedIn(eva, eva.crawlId, { name: 'Elsewhere' });
      const before = await everything(crawlId, dora, ana);

      const res = await j.changeVenue(ana, crawlId, anas.checkInId, { name: 'New' });
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ statusCode: 409, code: 'too_many_changes' });
      // A place of another crawl counts as the new place it was sent as: here too, where the
      // check-ins alone would fit, its answer is the one a place nobody has gets.
      const taken = await j.changeVenue(ana, crawlId, anas.checkInId, { id: theirs.place.id });
      expect([taken.status, taken.body]).toEqual([res.status, res.body]);
      expect(await everything(crawlId, dora, ana)).toEqual(before);

      // To a place the crawl has it is three, which fits exactly; then nothing fits.
      done(await j.changeVenue(ana, crawlId, anas.checkInId, { id: klet.place.id }));
      expect(await venueRecords(crawlId)).toBe(VENUE_CHANGE_RECORDS_MAX_PER_CRAWL);
      const full = await j.changeVenue(dora, crawlId, klet.checkInId, { id: mara });
      expect(full.body).toMatchObject({ statusCode: 409, code: 'too_many_changes' });
      // What changes nothing is still answered 200, and a check-in and an undo are still taken.
      done(await j.changeVenue(dora, crawlId, klet.checkInId, { id: klet.place.id }));
      const more = await checkedIn(ana, crawlId, { name: 'Bar' });
      done(await j.undo(ana, crawlId, more.checkInId));
    });

    it('a body that is not as the schema has it is 400 invalid_request, for a member and a stranger alike', async () => {
      const { ana, crawlId, anas } = await aStopOfThree();
      const stranger = await j.person('Stranger');
      const path = `/crawls/${crawlId}/check-ins/${anas.checkInId}/change-venue`;
      const good = { id: uuidV7(), name: 'Klet', lat: null, lng: null, accuracyM: null };
      const before = await j.crawlFeed(crawlId);
      for (const body of [
        {},
        { place: { ...good, name: '' } },
        { place: { ...good, name: 'x'.repeat(61) } },
        { place: { ...good, id: 'nope' } },
        { place: { ...good, lat: 46 } },
        { place: { ...good, more: 1 } },
        { place: good, more: 1 },
      ]) {
        for (const device of [ana, stranger]) {
          const res = await request(app.getHttpServer())
            .post(path)
            .set('Authorization', `Bearer ${device.token}`)
            .send(body);
          expect(res.status, JSON.stringify(body)).toBe(400);
          expect(res.body.code).toBe('invalid_request');
        }
      }
      expect(await j.crawlFeed(crawlId)).toEqual(before);
    });
  });

  describe('the refusals, in their order', () => {
    it('someone who is not a member gets the 404 of a crawl that does not exist, before anything else: on, ended, with any ID', async () => {
      const { dora, borut, cene, crawlId } = await aStopOfThree();
      const stranger = await j.person('Stranger');
      const waiting = await j.person('Waiting');
      await j.asked(waiting, dora);
      const declined = await j.person('Declined');
      const declinedId = await j.asked(declined, dora);
      expect((await j.answer(dora, crawlId, declinedId, 'decline')).status).toBe(200);
      expect((await j.leave(borut, crawlId)).status).toBe(200);
      await j.removed(dora, crawlId, cene);
      // One undone check-in, so an undone ID is among those that are tried.
      const extra = await checkedIn(dora, crawlId);
      done(await j.undo(dora, crawlId, extra.checkInId));
      const eva = await j.adminWithCrawl('Eva');
      await checkedIn(eva, eva.crawlId, { name: 'Elsewhere' });

      for (const outsider of [stranger, waiting, declined, borut, cene, eva]) {
        await j.expectCheckInCallsRefused(outsider, crawlId);
      }
      expect((await j.end(dora, crawlId)).status).toBe(200);
      for (const outsider of [stranger, borut, cene, eva]) {
        await j.expectCheckInCallsRefused(outsider, crawlId);
      }
    });

    it('their own check-in is not theirs to undo or move once they left or were removed', async () => {
      const { dora, ana, borut, cene, crawlId, anas, boruts, cenes } = await aStopOfThree();
      expect((await j.leave(ana, crawlId)).status).toBe(200);
      await j.removed(dora, crawlId, cene);
      const before = await everything(crawlId, dora, ana, cene);

      for (const res of [
        await j.undo(ana, crawlId, anas.checkInId),
        await j.changeVenue(ana, crawlId, anas.checkInId),
        await j.undo(cene, crawlId, cenes.checkInId),
        await j.changeVenue(cene, crawlId, cenes.checkInId),
      ]) {
        expect(res.status).toBe(404);
        expect(res.body).toEqual(NOT_FOUND);
      }
      expect(await everything(crawlId, dora, ana, cene)).toEqual(before);
      // The stop goes on without its first maker: only an admin can change it now. Borut, whose
      // check-in is the first of a member who is still there, does not inherit the right.
      notYours(await j.changeVenue(borut, crawlId, boruts.checkInId));
      notYours(await j.changeVenue(borut, crawlId, anas.checkInId));
      done(await j.changeVenue(dora, crawlId, anas.checkInId, { name: 'Klet' }));
      // The place is made by whoever changed the venue, not by the stop's first.
      expect((await j.placeRows(crawlId)).at(-1)).toMatchObject({
        name: 'Klet',
        created_by: dora.personId,
      });
    });

    it('a crawl that has ended: crawl_ended for a member, whatever else is wrong, and nothing is written', async () => {
      const { dora, ana, borut, crawlId, anas, boruts } = await aStopOfThree();
      done(await j.undo(borut, crawlId, boruts.checkInId));
      expect((await j.end(dora, crawlId)).status).toBe(200);
      const before = await everything(crawlId, dora, ana, borut);

      for (const caller of [dora, ana, borut]) {
        for (const id of [anas.checkInId, boruts.checkInId, uuidV7(), 'not-an-id']) {
          for (const res of [
            await j.undo(caller, crawlId, id),
            await j.changeVenue(caller, crawlId, id),
          ]) {
            expect(res.status).toBe(409);
            expect(res.body).toEqual(ENDED);
          }
        }
      }
      expect(await everything(crawlId, dora, ana, borut)).toEqual(before);
    });

    it('a check-in that is not there is one answer: undone, of another crawl, nobody’s ID, no ID at all; before the right is looked at', async () => {
      const { dora, cene, borut, crawlId, boruts } = await aStopOfThree();
      const eva = await j.adminWithCrawl('Eva');
      const theirs = await checkedIn(eva, eva.crawlId, { name: 'Elsewhere' });
      done(await j.undo(borut, crawlId, boruts.checkInId));
      const before = await everything(crawlId, dora, cene, eva);

      // Cene, a plain member who could do neither to someone else's, and Dora, who could do both.
      for (const caller of [cene, dora]) {
        for (const id of [boruts.checkInId, theirs.checkInId, uuidV7(), 'not-an-id']) {
          for (const res of [
            await j.undo(caller, crawlId, id),
            await j.changeVenue(caller, crawlId, id),
            await j.changeVenue(caller, crawlId, id, { id: theirs.place.id }),
          ]) {
            expect(res.status).toBe(409);
            expect(res.body).toEqual(GONE);
          }
        }
      }
      expect(await everything(crawlId, dora, cene, eva)).toEqual(before);
    });

    it('the right comes before the place: without it, a place of another crawl and the stop’s own place are both not_yours', async () => {
      const { borut, crawlId, anas, mara } = await aStopOfThree();
      const eva = await j.adminWithCrawl('Eva');
      const theirs = await checkedIn(eva, eva.crawlId, { name: 'Elsewhere' });
      const full = async () =>
        ds.query('UPDATE crawls SET venue_change_records = $1', [
          VENUE_CHANGE_RECORDS_MAX_PER_CRAWL,
        ]);

      for (const place of [{ id: theirs.place.id }, { id: mara }, {}]) {
        notYours(await j.changeVenue(borut, crawlId, anas.checkInId, place));
      }
      await full();
      for (const place of [{ id: theirs.place.id }, { id: mara }, {}]) {
        notYours(await j.changeVenue(borut, crawlId, anas.checkInId, place));
      }
    });
  });

  describe('what the others get', () => {
    it('a member’s pull has the gone and the check-ins written again', async () => {
      const { ana, cene, crawlId, anas, boruts } = await aStopOfThree();
      const from = (await j.crawlFeed(crawlId)).length;
      done(await j.changeVenue(ana, crawlId, anas.checkInId, { name: 'Klet', lat: 3, lng: 4 }));
      done(await j.undo(ana, crawlId, anas.checkInId));

      const { crawl, text } = await j.pull(cene, crawlId, from);

      if (crawl.status !== 'ok') throw new Error(crawl.status);
      expect(
        crawl.changes.map((change) =>
          'kind' in change ? ('gone' in change ? `${change.kind} gone` : change.kind) : 'hidden',
        ),
      ).toEqual(['place', 'check-in', 'check-in', 'check-in', 'check-in gone']);
      expect(crawl.changes.at(-1)).toMatchObject({ id: anas.checkInId, gone: true });
      expect(crawl.changes[2]).toMatchObject({ id: boruts.checkInId });
      // The place has the old position and no accuracy; nothing says when or by whom it was undone.
      expect(crawl.changes[0]).toMatchObject({ record: { name: 'Klet', lat: 46.05, lng: 14.5 } });
      expect(text).not.toContain('accuracy');
      expect(text).not.toContain('undone');
      expect(text).not.toContain('venue');
    });

    it('someone who left gets neither until the crawl ends', async () => {
      const { dora, ana, borut, crawlId, anas, boruts } = await aStopOfThree();
      expect((await j.leave(borut, crawlId)).status).toBe(200);
      const cap = (await j.pull(borut, crawlId, 0)).crawl;
      if (cap.status !== 'ok') throw new Error(cap.status);
      const mine = (await j.personFeed(borut)).length;

      done(await j.changeVenue(ana, crawlId, anas.checkInId, { name: 'Secret Klet' }));
      done(await j.undo(dora, crawlId, boruts.checkInId));

      for (const after of [0, cap.position, cap.position + 1, 1000]) {
        const { crawl, person, text } = await j.pull(borut, crawlId, after, mine);
        expect(crawl).toMatchObject({ status: 'ok', position: cap.position, more: false });
        expect(person.changes).toEqual([]);
        expect(text).not.toContain('Secret Klet');
      }
      expect((await j.end(dora, crawlId)).status).toBe(200);
      const { crawl, text } = await j.pull(borut, crawlId, cap.position);
      expect(text).toContain('Secret Klet');
      if (crawl.status !== 'ok') throw new Error(crawl.status);
      expect(
        crawl.changes.some(
          (change) =>
            'gone' in change && change.kind === 'check-in' && change.id === boruts.checkInId,
        ),
      ).toBe(true);
    });
  });
});
