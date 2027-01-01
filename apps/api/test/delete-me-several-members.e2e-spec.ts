import type { INestApplication } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import { expectGapless, joining, withoutNameOf } from './support/joining.js';

describe('DELETE /me, in a crawl with other people', () => {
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

  describe('the admin role', () => {
    it('passes to the member who has been in the crawl longest when the only admin goes', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      const cene = await j.person('Cene');
      clock.advance(60);
      await j.letIn(admin, cene);
      clock.advance(60);
      await j.letIn(admin, borut);
      const before = (await j.crawlFeed(admin.crawlId)).length;
      const borutBefore = await j.personFeed(borut);
      const ceneBefore = await j.personFeed(cene);

      expect((await j.deleteMe(admin)).status).toBe(204);

      expect(await j.members(admin.crawlId)).toEqual([
        { person_id: cene.personId, is_admin: true },
        { person_id: borut.personId, is_admin: false },
      ]);
      expect((await j.crawlFeed(admin.crawlId)).slice(before)).toMatchObject([
        { kind: 'member', record_id: admin.personId, record: null },
        {
          kind: 'member',
          record_id: cene.personId,
          record: { personId: cene.personId, name: 'Cene', isAdmin: true },
        },
        { kind: 'crawl-details', record: { startedByName: null } },
      ]);
      expectGapless(await j.crawlFeed(admin.crawlId));
      // The role is in the crawl's feed only: nobody's own feed is written.
      expect(await j.personFeed(borut)).toEqual(borutBefore);
      expect(await j.personFeed(cene)).toEqual(ceneBefore);

      // The new admin can do what an admin does.
      expect((await j.settings(cene, admin.crawlId, { name: 'Ours now' })).status).toBe(200);
      expect((await j.settings(borut, admin.crawlId, { name: 'Mine' })).status).toBe(403);
    });

    it('on a tie it passes to the lowest person ID', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      const cene = await j.person('Cene');
      clock.advance(60);
      // The one with the higher ID is let in first: the order of the rows must not decide.
      const [lowest, highest] = [borut, cene].sort((a, b) =>
        a.personId < b.personId ? -1 : 1,
      ) as [typeof borut, typeof borut];
      await j.letIn(admin, highest);
      await j.letIn(admin, lowest);

      expect((await j.deleteMe(admin)).status).toBe(204);
      expect((await j.members(admin.crawlId)).filter((m) => m.is_admin)).toEqual([
        { person_id: lowest.personId, is_admin: true },
      ]);
    });

    it('stays where it is when another admin remains, or when a plain member goes', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      const cene = await j.person('Cene');
      await j.letIn(admin, borut);
      await j.letIn(admin, cene);

      expect((await j.deleteMe(cene)).status).toBe(204);
      expect(await j.members(admin.crawlId)).toEqual([
        { person_id: admin.personId, is_admin: true },
        { person_id: borut.personId, is_admin: false },
      ]);

      const dora = await j.person('Dora');
      await j.letIn(admin, dora);
      await ds.query(
        'UPDATE crawl_members SET is_admin = true WHERE crawl_id = $1 AND person_id = $2',
        [admin.crawlId, dora.personId],
      );
      const before = (await j.crawlFeed(admin.crawlId)).length;
      expect((await j.deleteMe(admin)).status).toBe(204);
      expect(await j.members(admin.crawlId)).toEqual([
        { person_id: borut.personId, is_admin: false },
        { person_id: dora.personId, is_admin: true },
      ]);
      expect((await j.crawlFeed(admin.crawlId)).slice(before).map((c) => c.kind)).toEqual([
        'member',
        'crawl-details',
      ]);
    });
  });

  describe('the person’s own requests', () => {
    it('a waiting one goes, and the crawl’s feed is told', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      const requestId = await j.asked(borut, admin);
      const before = await j.crawlFeed(admin.crawlId);
      const adminBefore = await j.personFeed(admin);

      expect((await j.deleteMe(borut)).status).toBe(204);

      expect(await exists('persons', borut.personId)).toBe(false);
      expect(await j.requestRows(admin.crawlId)).toEqual([]);
      expect((await j.crawlFeed(admin.crawlId)).slice(before.length)).toMatchObject([
        { kind: 'join-request', record_id: requestId, record: null },
      ]);
      expect(await j.personFeed(admin)).toEqual(adminBefore);
      expect(await j.members(admin.crawlId)).toHaveLength(1);
      const answered = await j.answer(admin, admin.crawlId, requestId, 'let-in');
      expect(answered.status).toBe(409);
      expect(answered.body).toMatchObject({ code: 'request_gone' });
    });

    it('a declined one goes, the crawl’s feed is told nothing, and what it held loses the name', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      const requestId = await j.asked(borut, admin);
      expect((await j.answer(admin, admin.crawlId, requestId, 'decline')).status).toBe(200);
      const before = await j.crawlFeed(admin.crawlId);

      expect((await j.deleteMe(borut)).status).toBe(204);
      expect(await j.requestRows(admin.crawlId)).toEqual([]);
      expect(before.some((change) => change.record?.name === 'Borut')).toBe(true);
      expect(await j.crawlFeed(admin.crawlId)).toEqual(
        withoutNameOf(before, borut.personId, 'Borut'),
      );
    });
  });

  describe('the requests of other people', () => {
    it('stay when the crawl stays: the new admin can answer them', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      const cene = await j.person('Cene');
      await j.letIn(admin, borut);
      const requestId = await j.asked(cene, admin);
      const ceneBefore = await j.personFeed(cene);

      expect((await j.deleteMe(admin)).status).toBe(204);

      expect(await j.requestRows(admin.crawlId)).toEqual([{ id: requestId, status: 'waiting' }]);
      expect(await j.personFeed(cene)).toEqual(ceneBefore);
      expect((await j.answer(borut, admin.crawlId, requestId, 'let-in')).status).toBe(200);
      expect((await j.personFeed(cene)).at(-1)).toMatchObject({
        kind: 'join-request',
        record: { status: 'let-in', startedByName: null, memberCount: 2 },
      });
    });

    it('end with the crawl when its last member goes: nobody waits for ever', async () => {
      const admin = await j.adminWithCrawl();
      const borut = await j.person('Borut');
      const cene = await j.person('Cene');
      const waitingId = await j.asked(borut, admin);
      const declinedId = await j.asked(cene, admin);
      expect((await j.answer(admin, admin.crawlId, declinedId, 'decline')).status).toBe(200);
      const borutBefore = await j.personFeed(borut);
      const ceneBefore = await j.personFeed(cene);

      expect((await j.deleteMe(admin)).status).toBe(204);

      expect(await exists('crawls', admin.crawlId)).toBe(false);
      expect(await ds.query('SELECT 1 FROM join_requests')).toEqual([]);
      expect(await ds.query('SELECT 1 FROM crawl_changes')).toEqual([]);
      expect((await j.personFeed(borut)).slice(borutBefore.length)).toMatchObject([
        {
          kind: 'join-request',
          record_id: waitingId,
          record: {
            id: waitingId,
            crawlId: admin.crawlId,
            code: admin.code,
            status: 'ended',
            // The card they held, without the name of the starter, who is deleted.
            startedByName: null,
            memberCount: 1,
          },
        },
      ]);
      // The declined one is told only that the request is gone.
      expect((await j.personFeed(cene)).slice(ceneBefore.length)).toEqual([
        expect.objectContaining({ kind: 'join-request', record_id: declinedId, record: null }),
      ]);
      expectGapless(await j.personFeed(borut));
      expectGapless(await j.personFeed(cene));
      // Both can ask somewhere else now.
      const other = await j.adminWithCrawl('Dora');
      expect((await j.ask(borut, other.code)).status).toBe(200);
      expect((await j.ask(cene, other.code)).status).toBe(200);
    });
  });
});
