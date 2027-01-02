import {
  type Action,
  FEED_PAGE_SIZE,
  type MemberRecord,
  type PullRequest,
  type ReceivedCrawlFeedResult,
  type ReceivedPullResponse,
  registrationMessage,
} from '@izi-crawler/shared';
import { act, waitFor } from '@testing-library/react-native';

import { checkIn } from '../check-ins';
import { nowIso, resetClock } from '../clock';
import { startCrawl, useCrawls } from '../crawls';
import { migrate } from '../db/migrate';
import { migrations } from '../db/migrations';
import { createTestDatabase } from '../db/testing/test-database';
import type { Database } from '../db/types';
import { toBase64Url } from '../identity/base64url';
import { ensureIdentity, type Identity } from '../identity/identity';
import { createMemoryKeyStore, type KeyStore } from '../identity/key-store';
import { newId, resetIdSource } from '../ids';
import { setName } from '../me';
import { enqueue } from '../outbox/outbox';
import { generateKeyPair, sign } from '../signing';
import { pinClockAndIds, PINNED_TIME, renderDataHook } from '../testing/device-database';
import { ApiUnreachableError, type SyncApi } from './api';
import { forgottenByServer } from './forgotten-device';
import { createHttpApi } from './http-api';
import { HELD_CHANGES_MAX, pullFeeds } from './pull';
import { pushOutbox } from './push';
import { createSession, type Session } from './session';
import { createFakeServer, type FakeServer } from './testing/fake-server';

jest.mock('expo-crypto', () => jest.requireActual('../testing/expo-crypto-node'));

type OkCrawl = Extract<ReceivedCrawlFeedResult, { status: 'ok' }>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

let db: Database;
let server: FakeServer;
let session: Session;
let keyStore: KeyStore;
let me: Identity;

beforeEach(async () => {
  pinClockAndIds();
  db = createTestDatabase();
  await migrate(db, migrations);
  keyStore = createMemoryKeyStore();
  me = await ensureIdentity(db, keyStore);
  server = createFakeServer();
  session = createSession({ database: db, api: server, keyStore });
});

afterEach(async () => {
  resetClock();
  resetIdSource();
  await db.close();
});

const push = () => pushOutbox({ database: db, api: server, session });
const pull = (api: SyncApi = server) => pullFeeds({ database: db, api, session });

const requests = () =>
  server.calls.filter(({ call }) => call === 'pull').map(({ body }) => body as PullRequest);

const later = (ms: number) => new Date(Date.parse(PINNED_TIME) + ms).toISOString();

const readMe = () => db.get('SELECT name, server_name, name_action_id FROM me');
const readCrawls = () => db.all('SELECT * FROM crawls');
const readMembers = () => db.all('SELECT * FROM crawl_members ORDER BY rowid');
const readDetails = () => db.all('SELECT * FROM crawl_details ORDER BY crawl_id');
const readNotices = () => db.all('SELECT * FROM removal_notices ORDER BY removed_at');
const readMyRequest = () => db.all('SELECT * FROM my_join_request');
const readRequests = () => db.all('SELECT * FROM crawl_join_requests ORDER BY asked_at, rowid');
const memberNames = async () => (await readMembers()).map(({ name }) => name);

async function positions(): Promise<Record<string, number>> {
  const rows = await db.all<{ feed: string; position: number }>('SELECT * FROM feed_positions');
  return Object.fromEntries(rows.map(({ feed, position }) => [feed, position]));
}

const readTables = async () => ({
  me: await readMe(),
  crawls: await readCrawls(),
  members: await readMembers(),
  details: await readDetails(),
  positions: await positions(),
});

// Ana has a crawl, and the server has both. Nothing is pulled yet.
// The person's feed: profile, name, crawl. The crawl's feed: crawl, member, details.
async function pushCrawl(): Promise<string> {
  await setName(db, 'Ana');
  const crawlId = await startCrawl(db);
  await push();
  return crawlId;
}

// Another person, known to the server only.
async function registerOther(): Promise<string> {
  const { publicKey, privateKey } = await generateKeyPair();
  const ids = { deviceId: newId(), personId: newId(), publicKey: toBase64Url(publicKey) };
  const message = new TextEncoder().encode(registrationMessage(ids));
  await server.registerDevice({ ...ids, signature: toBase64Url(await sign(message, privateKey)) });
  return ids.personId;
}

const memberOf = (crawlId: string, personId: string, name: string): MemberRecord => ({
  crawlId,
  personId,
  name,
  isAdmin: false,
  joinedAt: nowIso(),
});

async function addBea(crawlId: string): Promise<string> {
  const personId = await registerOther();
  server.deliver(crawlId, memberOf(crawlId, personId, 'Bea'));
  return personId;
}

describe('what arrives', () => {
  it("the person's feed is written", async () => {
    server.setServerClockOffset(HOUR);
    const crawlId = await pushCrawl();
    await pull();
    expect(await readMe()).toEqual({ name: 'Ana', server_name: 'Ana', name_action_id: null });
    expect(await readCrawls()).toEqual([
      {
        id: crawlId,
        name: null,
        started_at: later(HOUR),
        ended_at: null,
        left_at: null,
        pending_action_id: null,
      },
    ]);
    expect(await positions()).toEqual({ person: 3, [crawlId]: 3 });
  });

  it('a person with no name yet gets their row', async () => {
    await pull();
    expect(await readMe()).toEqual({ name: null, server_name: null, name_action_id: null });
    expect(await positions()).toEqual({ person: 1 });
  });

  it("the crawl's feed is written in the same pull", async () => {
    server.setServerClockOffset(HOUR);
    const crawlId = await pushCrawl();
    await pull();
    expect(requests()).toEqual([
      { person: { after: 0 }, crawls: [] },
      { person: { after: 3 }, crawls: [{ crawlId, after: 0 }] },
    ]);
    expect(await readMembers()).toEqual([
      {
        crawl_id: crawlId,
        person_id: me.personId,
        name: 'Ana',
        is_admin: 1,
        joined_at: later(HOUR),
        pending_action_id: null,
      },
    ]);
  });

  it("the server's record replaces the waiting row", async () => {
    // More than the tolerance, so the server corrects the device's time.
    server.setServerClockOffset(MINUTE);
    const crawlId = await pushCrawl();
    const { result } = await renderDataHook(db, useCrawls);
    await waitFor(() =>
      expect(result.current).toMatchObject([{ startedAt: PINNED_TIME, sendState: 'waiting' }]),
    );
    await act(() => pull());
    const startedAt = later(MINUTE);
    await waitFor(() =>
      expect(result.current).toMatchObject([{ id: crawlId, startedAt, sendState: 'sent' }]),
    );
  });

  it('an older profile record does not overwrite a waiting name', async () => {
    await setName(db, 'Ana');
    await push();
    await setName(db, 'Anja');
    const waiting = await db.get<{ id: string }>('SELECT id FROM outbox');
    await pull();
    expect(await readMe()).toEqual({
      name: 'Anja',
      server_name: 'Ana',
      name_action_id: waiting!.id,
    });
    expect(await db.all('SELECT id, status FROM outbox')).toEqual([
      { id: waiting!.id, status: 'waiting' },
    ]);
  });

  it('an older member record does not overwrite a waiting name on my member row', async () => {
    await pushCrawl();
    await setName(db, 'Anja');
    await pull();
    expect(await memberNames()).toEqual(['Anja']);
    // Once the name is sent, the server's record is the one that shows.
    await push();
    await pull();
    expect(await memberNames()).toEqual(['Anja']);
    expect(await db.all('SELECT pending_action_id FROM crawl_members')).toEqual([
      { pending_action_id: null },
    ]);
  });

  it("a member record of mine is the server's when no name waits", async () => {
    const crawlId = await pushCrawl();
    await pull();
    server.deliver(crawlId, { ...memberOf(crawlId, me.personId, 'Server'), isAdmin: true });
    await pull();
    expect(await memberNames()).toEqual(['Server']);
  });

  it('a late change is written', async () => {
    const crawlId = await pushCrawl();
    await pull();
    await addBea(crawlId);
    await pull();
    expect(await readMembers()).toMatchObject([
      { name: 'Ana', is_admin: 1 },
      { name: 'Bea', is_admin: 0 },
    ]);
    expect(await positions()).toEqual({ person: 3, [crawlId]: 4 });
  });

  it('an ended crawl gets its end', async () => {
    const crawlId = await pushCrawl();
    await pull();
    server.crawlEnds(crawlId);
    await pull();
    expect(await readCrawls()).toMatchObject([{ id: crawlId, ended_at: PINNED_TIME }]);
  });

  // "End the crawl" writes the end from its own answer; a page built before it may come after.
  it('an older record does not put an ended crawl back on', async () => {
    const crawlId = await pushCrawl();
    await db.run('UPDATE crawls SET ended_at = ? WHERE id = ?', [
      '2026-12-31T23:00:00.000Z',
      crawlId,
    ]);
    await pull();
    expect(await readCrawls()).toMatchObject([
      { id: crawlId, ended_at: '2026-12-31T23:00:00.000Z' },
    ]);
    server.crawlEnds(crawlId);
    await pull();
    expect(await readCrawls()).toMatchObject([{ id: crawlId, ended_at: PINNED_TIME }]);
  });
});

describe('a change the app cannot read', () => {
  it.each<[string, () => object]>([
    ['of an unknown kind', () => ({ kind: 'photo', id: newId(), record: { size: 3 } })],
    ['of an unknown kind that is gone', () => ({ kind: 'photo', id: newId(), gone: true })],
    ['of a known kind with a broken record', () => ({ kind: 'crawl', id: newId(), record: {} })],
  ])("%s is skipped in the person's feed", async (_name, unreadable) => {
    await setName(db, 'Ana');
    await push();
    server.deliverRaw(me.personId, unreadable());
    const crawlId = await startCrawl(db);
    await push();

    await pull();
    // The name before it and the crawl after it.
    expect(await readMe()).toMatchObject({ server_name: 'Ana' });
    expect(await readCrawls()).toMatchObject([{ id: crawlId, pending_action_id: null }]);
    expect(await positions()).toEqual({ person: 4, [crawlId]: 3 });

    await pull();
    expect(requests().at(-1)).toEqual({ person: { after: 4 }, crawls: [{ crawlId, after: 3 }] });
  });

  it.each<[string, () => object]>([
    ['of an unknown kind', () => ({ kind: 'photo', id: newId(), record: { size: 3 } })],
    ['of a known kind with a broken record', () => ({ kind: 'member', id: newId(), record: {} })],
    // A request to join that is not this reader's to have.
    ['that is its number alone', () => ({})],
  ])("%s is skipped in a crawl's feed", async (_name, unreadable) => {
    const crawlId = await pushCrawl();
    server.deliverRaw(crawlId, unreadable());
    await addBea(crawlId);

    await pull();
    expect(await memberNames()).toEqual(['Ana', 'Bea']);
    expect(await positions()).toEqual({ person: 3, [crawlId]: 5 });

    await pull();
    expect(requests().at(-1)).toEqual({ person: { after: 3 }, crawls: [{ crawlId, after: 5 }] });
  });

  it("a check-in's gone takes no member away, whatever its ID, and leaves no table behind", async () => {
    const crawlId = await pushCrawl();
    const beaId = await addBea(crawlId);
    const placeId = newId();
    server.deliverRaw(crawlId, {
      kind: 'place',
      id: placeId,
      record: {
        id: placeId,
        crawlId,
        name: 'Pri Mari',
        lat: 46.05,
        lng: 14.5,
        source: 'user',
        sourceId: null,
        sameAs: null,
        sameAsCheckInId: null,
      },
    });
    // With a member's ID, as no server would send it: whatever a check-in's ID is, its changes
    // are no member's.
    server.deliverRaw(crawlId, {
      kind: 'check-in',
      id: beaId,
      record: {
        id: beaId,
        crawlId,
        placeId,
        personId: beaId,
        name: 'Bea',
        happenedAt: nowIso(),
      },
    });
    server.deliverRaw(crawlId, { kind: 'check-in', id: beaId, gone: true });
    const before = await db.all('SELECT name FROM sqlite_master ORDER BY name');

    await pull();

    expect(await memberNames()).toEqual(['Ana', 'Bea']);
    expect(await positions()).toEqual({ person: 3, [crawlId]: 7 });
    expect(await db.all('SELECT name FROM sqlite_master ORDER BY name')).toEqual(before);
    // The place is stored, and the check-in came and went.
    expect(await db.all('SELECT id FROM crawl_places')).toEqual([{ id: placeId }]);
    expect(await db.all('SELECT id FROM check_ins')).toEqual([]);
  });

  it("a crawl's feed that ends below the device's position, as for someone who left, is kept there", async () => {
    const crawlId = await pushCrawl();
    await addBea(crawlId);
    await pull();
    expect(await positions()).toEqual({ person: 3, [crawlId]: 4 });
    // The server's answer to someone who left at 2 and asks from beyond it: the feed from its
    // start up to the number they left at, which is all the device held then.
    const capped: SyncApi = {
      ...server,
      pull: async (token, request) => {
        const answer = await server.pull(token, {
          ...request,
          crawls: request.crawls.map((crawl) => ({ ...crawl, after: 0 })),
        });
        return {
          ...answer,
          crawls: answer.crawls.map((crawl) =>
            crawl.status === 'ok'
              ? {
                  ...crawl,
                  changes: crawl.changes.filter((change) => change.seq <= 2),
                  position: 2,
                  more: false,
                }
              : crawl,
          ),
        };
      },
    };

    await pull(capped);
    expect(await positions()).toEqual({ person: 3, [crawlId]: 2 });
    expect((await memberNames()).sort()).toEqual(['Ana', 'Bea']);
    // The cap goes (the crawl ended): the device reads on from its number, with no gap.
    await pull();
    expect(requests().at(-1)).toEqual({ person: { after: 3 }, crawls: [{ crawlId, after: 2 }] });
    expect(await positions()).toEqual({ person: 3, [crawlId]: 4 });
  });

  it("a request to join the crawl is stored while it waits, with the person's name as it is now", async () => {
    const crawlId = await pushCrawl();
    await pull();
    const { requestId, personId } = server.someoneAsks(crawlId, 'Dora');
    await pull();
    const row = { id: requestId, crawl_id: crawlId, name: 'Dora', removed_earlier: 0 };
    expect(await readRequests()).toMatchObject([row]);

    // A new name is the same request, written again.
    server.deliverRaw(crawlId, {
      kind: 'join-request',
      id: requestId,
      record: { id: requestId, crawlId, name: 'Dorotea', askedAt: later(0), removedEarlier: true },
    });
    await pull();
    expect(await readRequests()).toEqual([
      { ...row, name: 'Dorotea', asked_at: later(0), removed_earlier: 1 },
    ]);
    // The person who asked is nobody's member.
    expect(await memberNames()).toEqual(['Ana']);
    expect(server.persons.has(personId)).toBe(true);
  });

  it.each(['let-in', 'decline'] as const)(
    'an answered request is gone (%s), and a gone request is not a gone member',
    async (answer) => {
      const crawlId = await pushCrawl();
      const { requestId } = server.someoneAsks(crawlId, 'Dora');
      const other = server.someoneAsks(crawlId, 'Edo');
      await pull();
      expect(await readRequests()).toHaveLength(2);
      server.answerRequest(requestId, answer);
      // Whatever its ID: a gone request of the member's own ID takes no member away.
      server.deliverRaw(crawlId, { kind: 'join-request', id: me.personId, gone: true });
      await pull();
      expect(await readRequests()).toMatchObject([{ id: other.requestId, name: 'Edo' }]);
      expect(await memberNames()).toEqual(answer === 'let-in' ? ['Ana', 'Dora'] : ['Ana']);
    },
  );

  it('a cancelled request is gone, and so is every request when the crawl ends', async () => {
    const crawlId = await pushCrawl();
    const dora = server.someoneAsks(crawlId, 'Dora');
    server.someoneAsks(crawlId, 'Edo');
    await pull();
    server.requestCancelled(dora.requestId);
    await pull();
    expect(await readRequests()).toMatchObject([{ name: 'Edo' }]);
    server.crawlEnds(crawlId);
    await pull();
    expect(await readRequests()).toEqual([]);
    expect(await readCrawls()).toMatchObject([{ id: crawlId }]);
  });

  it("a crawl that goes takes its requests with it, and leaves another crawl's alone", async () => {
    const crawlId = await pushCrawl();
    server.someoneAsks(crawlId, 'Dora');
    await pull();
    const other = newId();
    await db.run(
      `INSERT INTO crawl_join_requests (id, crawl_id, name, asked_at, removed_earlier)
       VALUES ('other', ?, 'Fani', ?, 0)`,
      [other, later(0)],
    );
    server.deliverCrawlGone(me.personId, crawlId);
    await pull();
    expect(await readRequests()).toMatchObject([{ id: 'other', crawl_id: other }]);
  });

  it('is skipped when it is all a page has', async () => {
    await pushCrawl();
    server.deliverRaw(me.personId, { kind: 'photo', id: newId(), gone: true });
    server.setPageSize(1);
    await pull();
    expect((await positions()).person).toBe(4);
  });
});

describe("a crawl's details", () => {
  const CODE = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/;
  const detailsOf = (crawlId: string) =>
    db.get<{ invite_code: string | null; lets_in: string; started_by_name: string | null }>(
      'SELECT invite_code, lets_in, started_by_name FROM crawl_details WHERE crawl_id = ?',
      [crawlId],
    );

  it('come with the crawl: the code, who lets people in and who started it', async () => {
    const crawlId = await pushCrawl();
    expect(await readDetails()).toEqual([]);
    await pull();
    const details = await detailsOf(crawlId);
    expect(details).toEqual({
      invite_code: server.details.get(crawlId)!.inviteCode,
      lets_in: 'admins',
      started_by_name: 'Ana',
    });
    expect(details!.invite_code).toMatch(CODE);
  });

  it('a change of who lets people in replaces the row, and the code stays', async () => {
    const crawlId = await pushCrawl();
    await pull();
    const { invite_code } = (await detailsOf(crawlId))!;
    server.settingsChange(crawlId, { letsIn: 'members' });
    await pull();
    expect(await readDetails()).toEqual([
      { crawl_id: crawlId, invite_code, lets_in: 'members', started_by_name: 'Ana' },
    ]);
  });

  it('a new name of the crawl comes in its feed, and leaves the details alone', async () => {
    const crawlId = await pushCrawl();
    await pull();
    const before = await readDetails();
    server.settingsChange(crawlId, { name: 'Stag night' });
    await pull();
    expect(await readCrawls()).toMatchObject([{ id: crawlId, name: 'Stag night' }]);
    expect(await readDetails()).toEqual(before);
    server.settingsChange(crawlId, { name: null });
    await pull();
    expect(await readCrawls()).toMatchObject([{ id: crawlId, name: null }]);
  });

  it('the end takes the code away', async () => {
    const crawlId = await pushCrawl();
    await pull();
    server.crawlEnds(crawlId);
    await pull();
    expect(await detailsOf(crawlId)).toEqual({
      invite_code: null,
      lets_in: 'admins',
      started_by_name: 'Ana',
    });
  });

  it('a record as a newer server could send it is skipped, and the row stays', async () => {
    const crawlId = await pushCrawl();
    await pull();
    const before = await readDetails();
    server.deliverRaw(crawlId, {
      kind: 'crawl-details',
      id: crawlId,
      record: { crawlId, inviteCode: 'K7P2QX', letsIn: 'observers', startedByName: 'Ana' },
    });
    await pull();
    expect(await readDetails()).toEqual(before);
    expect((await positions())[crawlId]).toBe(4);
  });
});

// What migration 3 asks for: every position is 0 again, and the rows are still there.
describe('my own request to join', () => {
  // Ana has a name on the server and is in no crawl; Cita's crawl is on the server.
  async function named() {
    await setName(db, 'Ana');
    await push();
    await pull();
    return server.crawlOf('Cita');
  }
  const ask = async (code: string) =>
    (await session.withToken((token) => server.askToJoin(token, { requestId: newId(), code })))
      .request;

  it('is stored as the feed has it, and never becomes a crawl on the device', async () => {
    const { crawlId, code } = await named();
    const request = await ask(code);
    await pull();
    expect(await readMyRequest()).toEqual([
      {
        id: request.id,
        crawl_id: crawlId,
        code,
        crawl_name: null,
        crawl_started_at: PINNED_TIME,
        started_by_name: 'Cita',
        member_count: 1,
        answered_by: 'admins',
        status: 'waiting',
        asked_at: PINNED_TIME,
      },
    ]);
    expect(await readCrawls()).toEqual([]);
    expect(Object.keys(await positions())).toEqual(['person']);
  });

  it('follows the record: who answers and the name, declined, and gone when it is cancelled', async () => {
    const { crawlId, code } = await named();
    const request = await ask(code);
    server.settingsChange(crawlId, { letsIn: 'members', name: 'Stag' });
    await pull();
    expect(await readMyRequest()).toMatchObject([
      { status: 'waiting', answered_by: 'members', crawl_name: 'Stag' },
    ]);
    server.answerRequest(request.id, 'decline');
    await pull();
    expect(await readMyRequest()).toMatchObject([{ id: request.id, status: 'declined' }]);
    await session.withToken((token) => server.cancelJoinRequest(token, request.id));
    await pull();
    expect(await readMyRequest()).toEqual([]);
  });

  it('let in: the crawl comes with its members, and the row keeps the last record', async () => {
    const { crawlId, code } = await named();
    const request = await ask(code);
    await pull();
    server.answerRequest(request.id, 'let-in');
    await pull();
    expect(await readMyRequest()).toMatchObject([{ id: request.id, status: 'let-in' }]);
    expect(await readCrawls()).toMatchObject([{ id: crawlId, ended_at: null }]);
    expect(await memberNames()).toEqual(['Cita', 'Ana']);
    expect(await readDetails()).toMatchObject([{ crawl_id: crawlId, invite_code: code }]);
  });

  it('the crawl ends while it waits: the row says so and stays', async () => {
    const { crawlId, code } = await named();
    await ask(code);
    await pull();
    server.crawlEnds(crawlId);
    await pull();
    expect(await readMyRequest()).toMatchObject([{ status: 'ended', code }]);
    expect(await readCrawls()).toEqual([]);
  });

  it('gone for another request leaves the one the device holds', async () => {
    const { code } = await named();
    const request = await ask(code);
    await pull();
    server.deliverRaw(me.personId, { kind: 'join-request', id: newId(), gone: true });
    await pull();
    expect(await readMyRequest()).toMatchObject([{ id: request.id, status: 'waiting' }]);
  });

  it('a newer request replaces the row an older one left', async () => {
    const first = await named();
    await ask(first.code);
    server.crawlEnds(first.crawlId);
    await pull();
    const second = server.crawlOf('Dan');
    const request = await ask(second.code);
    await pull();
    expect(await readMyRequest()).toMatchObject([
      { id: request.id, crawl_id: second.crawlId, status: 'waiting' },
    ]);
  });

  it('read again from the start of the feed, it ends as it was', async () => {
    const first = await named();
    const declined = await ask(first.code);
    server.answerRequest(declined.id, 'decline');
    const again = await ask(first.code);
    server.answerRequest(again.id, 'let-in');
    await pull();
    server.crawlEnds(first.crawlId);
    const second = server.crawlOf('Dan');
    const cancelled = await ask(second.code);
    await session.withToken((token) => server.cancelJoinRequest(token, cancelled.id));
    const waiting = await ask(second.code);
    await pull();
    const before = { ...(await readTables()), request: await readMyRequest() };
    expect(before.request).toMatchObject([{ id: waiting.id, status: 'waiting' }]);

    await db.run('DELETE FROM my_join_request');
    await db.run('UPDATE feed_positions SET position = 0');
    await pull();
    expect({ ...(await readTables()), request: await readMyRequest() }).toEqual(before);
  });

  it('a device the server forgot has no request any more', async () => {
    const { code } = await named();
    await ask(code);
    await pull();
    expect(await readMyRequest()).toHaveLength(1);
    await db.transaction((tx) => forgottenByServer(tx));
    expect(await readMyRequest()).toEqual([]);
  });

  it("a forgotten device drops the requests of a crawl it drops, and keeps a synced crawl's", async () => {
    const crawlId = await pushCrawl();
    // The start was accepted and never pulled: the crawl goes with the old person.
    await db.run(
      `INSERT INTO crawl_join_requests (id, crawl_id, name, asked_at, removed_earlier)
       VALUES ('r1', ?, 'Dora', ?, 0)`,
      [crawlId, later(0)],
    );
    await db.run(
      `INSERT INTO crawl_join_requests (id, crawl_id, name, asked_at, removed_earlier)
       VALUES ('r2', 'another-crawl', 'Edo', ?, 0)`,
      [later(0)],
    );
    await db.transaction((tx) => forgottenByServer(tx));
    expect(await readCrawls()).toEqual([]);
    expect(await readRequests()).toMatchObject([{ id: 'r2' }]);
  });
});

describe('the feeds read again from their start, over the rows that are there', () => {
  const readAgain = () => db.run('UPDATE feed_positions SET position = 0');

  it('ends with the same rows and positions, and brings the details an older app passed over', async () => {
    const crawlId = await pushCrawl();
    const bea = await addBea(crawlId);
    server.deliverGone(crawlId, 'member', bea);
    server.settingsChange(crawlId, { name: 'Stag night', letsIn: 'members' });
    await setName(db, 'Anja');
    await push();
    await pull();
    const before = await readTables();
    expect(before.crawls).toMatchObject([{ name: 'Stag night' }]);
    expect(before.members).toMatchObject([{ name: 'Anja' }]);

    // As an app from before the table left it.
    await db.run('DELETE FROM crawl_details');
    await readAgain();
    await pull();
    expect(await readTables()).toEqual(before);
    expect(before.details).toMatchObject([{ lets_in: 'members', started_by_name: 'Ana' }]);
  });

  it('brings the requests that wait, and none that was answered or cancelled before', async () => {
    const crawlId = await pushCrawl();
    const dora = server.someoneAsks(crawlId, 'Dora');
    const edo = server.someoneAsks(crawlId, 'Edo');
    const fani = server.someoneAsks(crawlId, 'Fani');
    server.answerRequest(edo.requestId, 'decline');
    server.requestCancelled(fani.requestId);
    await pull();
    // As an app from before the table left it: the changes were passed over.
    await db.run('DELETE FROM crawl_join_requests');
    await readAgain();
    await pull();
    expect(await readRequests()).toMatchObject([{ id: dora.requestId, name: 'Dora' }]);
  });

  it('an ended crawl stays ended, with its end time, and has no code', async () => {
    const crawlId = await pushCrawl();
    await pull();
    server.crawlEnds(crawlId);
    await pull();
    const before = await readTables();
    await readAgain();
    await pull();
    expect(await readTables()).toEqual(before);
    expect(before.crawls).toMatchObject([{ id: crawlId, ended_at: PINNED_TIME }]);
    expect(before.details).toMatchObject([{ invite_code: null }]);
  });

  it('a name that waits stays the one that shows, and a start that waits is not touched', async () => {
    const crawlId = await pushCrawl();
    await pull();
    server.crawlEnds(crawlId);
    await pull();
    await setName(db, 'Anja');
    const waiting = await startCrawl(db);
    // A record replaces its row, which moves it to the end of its table: the order is not kept.
    const byId = async () => {
      const { crawls, members, ...rest } = await readTables();
      const key = (row: unknown) => JSON.stringify(row);
      const sorted = (rows: unknown[]) => [...rows].sort((x, y) => key(x).localeCompare(key(y)));
      return { ...rest, crawls: sorted(crawls), members: sorted(members) };
    };
    const before = await byId();
    await readAgain();
    await pull();
    expect(await byId()).toEqual(before);
    expect(before.me).toMatchObject({ name: 'Anja', server_name: 'Ana' });
    expect(before.crawls).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: waiting, ended_at: null })]),
    );
    expect(await db.all('SELECT type FROM outbox ORDER BY seq')).toEqual([
      { type: 'set-name' },
      { type: 'start-crawl' },
    ]);
  });

  it('a crawl the person is no longer in goes, as it would have', async () => {
    const crawlId = await pushCrawl();
    await pull();
    await readAgain();
    server.dropFromCrawl(me.personId, crawlId);
    await pull();
    expect(await readCrawls()).toEqual([]);
    expect(await readDetails()).toEqual([]);
  });
});

describe("a poll's smaller pull", () => {
  const live = () => pullFeeds({ database: db, api: server, session, scope: 'live' });

  async function endedAndOn(): Promise<{ ended: string; on: string }> {
    const ended = await pushCrawl();
    await pull();
    server.crawlEnds(ended);
    await pull();
    const on = await startCrawl(db);
    await push();
    await pull();
    return { ended, on };
  }

  it("asks the person's feed and the crawls that are on, and no ended crawl", async () => {
    const { ended, on } = await endedAndOn();
    const count = requests().length;
    await live();
    expect(requests().slice(count)).toEqual([
      { person: { after: 5 }, crawls: [{ crawlId: on, after: 3 }] },
    ]);
    await pull();
    expect(
      requests()
        .at(-1)!
        .crawls.map(({ crawlId }) => crawlId)
        .sort(),
    ).toEqual([ended, on].sort());
  });

  it('brings a change of a crawl that is on', async () => {
    const { on } = await endedAndOn();
    server.settingsChange(on, { name: 'Stag night', letsIn: 'members' });
    await live();
    expect(await db.get('SELECT name FROM crawls WHERE id = ?', [on])).toEqual({
      name: 'Stag night',
    });
    expect(await db.get('SELECT lets_in FROM crawl_details WHERE crawl_id = ?', [on])).toEqual({
      lets_in: 'members',
    });
  });

  it("brings an end, with the crawl's own last records, and then leaves that crawl alone", async () => {
    const { on } = await endedAndOn();
    server.crawlEnds(on);
    await live();
    expect(await db.get('SELECT ended_at FROM crawls WHERE id = ?', [on])).toEqual({
      ended_at: PINNED_TIME,
    });
    expect(await db.get('SELECT invite_code FROM crawl_details WHERE crawl_id = ?', [on])).toEqual({
      invite_code: null,
    });
    expect((await positions())[on]).toBe(5);

    await live();
    expect(requests().at(-1)).toEqual({ person: { after: 6 }, crawls: [] });
  });

  it('reads a crawl that ends on the way to its end, over more than one page', async () => {
    const { on } = await endedAndOn();
    server.crawlEnds(on);
    // One record a page: the end comes first, and the details with no code in a later answer.
    server.setPageSize(1);
    await live();
    expect(await db.get('SELECT ended_at FROM crawls WHERE id = ?', [on])).toEqual({
      ended_at: PINNED_TIME,
    });
    expect(await db.get('SELECT invite_code FROM crawl_details WHERE crawl_id = ?', [on])).toEqual({
      invite_code: null,
    });
    expect((await positions())[on]).toBe(5);
  });

  it('reads a crawl the person is newly in, named by their own feed', async () => {
    await live();
    expect(requests()).toEqual([{ person: { after: 0 }, crawls: [] }]);
    const crawlId = await pushCrawl();
    await live();
    expect(await readMembers()).toHaveLength(1);
    expect(await positions()).toEqual({ person: 3, [crawlId]: 3 });
  });
});

describe('what goes', () => {
  it('a gone change removes its row', async () => {
    const crawlId = await pushCrawl();
    const bea = await addBea(crawlId);
    await pull();
    expect(await memberNames()).toEqual(['Ana', 'Bea']);

    server.deliverGone(crawlId, 'member', bea);
    await pull();
    expect(await memberNames()).toEqual(['Ana']);
    expect(await positions()).toEqual({ person: 3, [crawlId]: 5 });
  });

  it("a crawl gone from the person's feed takes its members and its position with it", async () => {
    const crawlId = await pushCrawl();
    await pull();
    expect(await readDetails()).toHaveLength(1);
    server.deliverCrawlGone(me.personId, crawlId);
    await pull();
    expect(await readCrawls()).toEqual([]);
    expect(await readMembers()).toEqual([]);
    expect(await readDetails()).toEqual([]);
    expect(await positions()).toEqual({ person: 4 });
  });

  it('a crawl gone from its own feed takes its members and its position with it', async () => {
    const crawlId = await pushCrawl();
    await pull();
    server.deliverGone(crawlId, 'crawl', crawlId);
    await pull();
    expect(await readCrawls()).toEqual([]);
    expect(await readMembers()).toEqual([]);
    expect(await positions()).toEqual({ person: 3 });
  });

  it('a crawl that goes and comes back in one answer is read again from its start', async () => {
    const crawlId = await pushCrawl();
    await addBea(crawlId);
    await pull();
    server.deliverCrawlGone(me.personId, crawlId);
    server.crawlEnds(crawlId);
    await pull();
    expect(await memberNames()).toEqual(['Ana', 'Bea']);
    expect(await positions()).toEqual({ person: 5, [crawlId]: 6 });
  });

  it('a crawl removed after it was read to its end is read again when it is named again', async () => {
    const crawlId = await pushCrawl();
    // One change a page. The crawl has five, and is read before the person's feed removes it.
    for (let i = 0; i < 6; i++) server.deliverCrawlGone(me.personId, newId());
    server.deliverCrawlGone(me.personId, crawlId);
    server.crawlEnds(crawlId);
    server.setPageSize(1);
    await pull();
    expect(await readCrawls()).toMatchObject([{ id: crawlId, ended_at: PINNED_TIME }]);
    expect(await memberNames()).toEqual(['Ana']);
    expect(await positions()).toEqual({ person: 11, [crawlId]: 5 });
  });

  it('a crawl gone from its own feed is removed again when it is named again', async () => {
    const crawlId = await pushCrawl();
    // One change a page. The crawl's last one is its removal, and the person's feed still has its end.
    for (let i = 0; i < 6; i++) server.deliverCrawlGone(me.personId, newId());
    server.crawlEnds(crawlId);
    server.deliverGone(crawlId, 'crawl', crawlId);
    server.setPageSize(1);
    await pull();
    expect(await readCrawls()).toEqual([]);
    expect(await readDetails()).toEqual([]);
    expect(await positions()).toEqual({ person: 10 });
  });

  it('a crawl that answers unavailable is dropped', async () => {
    const crawlId = await pushCrawl();
    await pull();
    server.dropFromCrawl(me.personId, crawlId);
    await pull();
    expect(await readCrawls()).toEqual([]);
    expect(await readMembers()).toEqual([]);
    expect(await readDetails()).toEqual([]);
    expect(await positions()).toEqual({ person: 3 });

    await pull();
    expect(requests().at(-1)).toEqual({ person: { after: 3 }, crawls: [] });
  });

  it('a crawl named again after it answered unavailable is dropped again', async () => {
    const crawlId = await pushCrawl();
    // One change a page. The new name comes with the unavailable answer, and the end after it.
    await setName(db, 'Anja');
    await push();
    server.crawlEnds(crawlId);
    server.dropFromCrawl(me.personId, crawlId);
    server.setPageSize(1);
    await pull();
    expect(await readCrawls()).toEqual([]);
    expect(await positions()).toEqual({ person: 5 });
  });

  it('a crawl still waiting to be sent is not asked for and stays', async () => {
    const crawlId = await startCrawl(db);
    await pull();
    expect(requests()).toEqual([{ person: { after: 0 }, crawls: [] }]);
    expect(await readCrawls()).toMatchObject([{ id: crawlId }]);
    expect(await db.all('SELECT status FROM outbox')).toEqual([{ status: 'waiting' }]);
  });
});

describe('the requests', () => {
  it('a feed with more is read to its end', async () => {
    for (const name of ['A', 'B', 'C', 'D', 'E', 'F']) await setName(db, name);
    await push();
    server.setPageSize(2);
    const stored: Promise<Record<string, number>>[] = [];
    const stop = db.onChange((tables) => {
      if (tables.has('feed_positions')) stored.push(positions());
    });
    await pull();
    stop();
    expect(requests().map(({ person }) => person.after)).toEqual([0, 2, 4, 6]);
    // Read from its start, so written whole: see "the person's feed read again over several
    // pages".
    expect(await Promise.all(stored)).toEqual([{ person: 7 }]);
    expect(await readMe()).toMatchObject({ name: 'F', server_name: 'F' });
  });

  it("the person's feed with more, read on from where it was, is written page by page", async () => {
    await setName(db, 'A');
    await push();
    await pull();
    for (const name of ['B', 'C', 'D', 'E', 'F']) await setName(db, name);
    await push();
    server.setPageSize(2);
    const stored: Promise<Record<string, number>>[] = [];
    const stop = db.onChange((tables) => {
      if (tables.has('feed_positions')) stored.push(positions());
    });
    const before = requests().length;
    await pull();
    stop();
    expect(
      requests()
        .slice(before)
        .map(({ person }) => person.after),
    ).toEqual([2, 4, 6]);
    expect(await Promise.all(stored)).toEqual([4, 6, 7].map((person) => ({ person })));
    expect(await readMe()).toMatchObject({ name: 'F', server_name: 'F' });
  });

  it("a crawl's feed with more is read to its end", async () => {
    const crawlId = await pushCrawl();
    await pull();
    for (let i = 0; i < 5; i++) server.deliver(crawlId, memberOf(crawlId, me.personId, `Ana ${i}`));
    server.setPageSize(2);
    const before = requests().length;
    await pull();
    const asked = requests().slice(before);
    expect(asked.map(({ crawls }) => crawls)).toEqual(
      [3, 5, 7].map((after) => [{ crawlId, after }]),
    );
    expect(await memberNames()).toEqual(['Ana 4']);
    expect(await positions()).toEqual({ person: 3, [crawlId]: 8 });
  });

  it('150 crawls are asked for as 100 and 50', async () => {
    const ids = Array.from({ length: 150 }, () => newId());
    await db.transaction(async (tx) => {
      for (const id of ids) {
        await tx.run('INSERT INTO crawls (id, started_at) VALUES (?, ?)', [id, nowIso()]);
        await tx.run('INSERT INTO feed_positions (feed, position) VALUES (?, 4)', [id]);
      }
    });
    await pull();
    expect(requests().map(({ crawls }) => crawls.length)).toEqual([100, 50]);
    const asked = requests().flatMap(({ crawls }) => crawls);
    expect(asked).toEqual([...ids].sort().map((crawlId) => ({ crawlId, after: 4 })));
    expect(await readCrawls()).toEqual([]);
    expect(await positions()).toEqual({ person: 1 });
  });

  it('the positions survive a restart', async () => {
    const crawlId = await pushCrawl();
    await pull();
    const before = await readTables();
    const count = requests().length;

    session = createSession({ database: db, api: server, keyStore });
    const answers: unknown[] = [];
    await pull({
      ...server,
      async pull(...args) {
        const response = await server.pull(...args);
        answers.push(response);
        return response;
      },
    });
    expect(requests().slice(count)).toEqual([
      { person: { after: 3 }, crawls: [{ crawlId, after: 3 }] },
    ]);
    expect(answers).toMatchObject([{ person: { changes: [] }, crawls: [{ changes: [] }] }]);
    expect(await readTables()).toEqual(before);
  });

  it('a server that starts again from 1 is followed', async () => {
    const crawlId = await pushCrawl();
    await pull();
    expect(await positions()).toEqual({ person: 3, [crawlId]: 3 });

    server.forgetDevice(me.deviceId);
    // The session registers the device again.
    await pull();
    expect(await positions()).toEqual({ person: 1 });
    expect(await readCrawls()).toEqual([]);
    expect(await readMembers()).toEqual([]);
  });

  it("a page's position replaces a higher stored one", async () => {
    const crawlId = await pushCrawl();
    await pull();
    await db.run('UPDATE feed_positions SET position = 9');
    await pull();
    expect(requests().at(-1)).toEqual({ person: { after: 9 }, crawls: [{ crawlId, after: 9 }] });
    expect(await positions()).toEqual({ person: 3, [crawlId]: 3 });
  });

  it('a feed that never ends is given up after 1000 requests', async () => {
    let count = 0;
    const endless: SyncApi = {
      ...server,
      async pull() {
        count += 1;
        return { person: { changes: [], position: 0, more: true }, crawls: [] };
      },
    };
    await expect(pull(endless)).rejects.toThrow('1000');
    expect(count).toBe(1000);
  });
});

describe('an answer that cannot be used', () => {
  const unusable = { name: 'ApiResponseError', status: 200, code: null };

  it('a change with no number writes nothing and rejects', async () => {
    await pushCrawl();
    const before = await readTables();
    const { personId } = me;
    const changes = [
      { seq: 1, kind: 'profile', id: personId, record: { personId, name: 'Bor' } },
      { kind: 'photo', id: newId(), gone: true },
    ];
    const body = { person: { changes, position: 2, more: false }, crawls: [] };
    const fetchImpl = jest.fn(async () => new Response(JSON.stringify(body)));
    const http = createHttpApi('http://api', { fetchImpl });
    await expect(pull({ ...server, pull: http.pull })).rejects.toMatchObject(unusable);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await readTables()).toEqual(before);
  });

  it('a gap next to a skipped change writes nothing and rejects', async () => {
    await pushCrawl();
    server.deliverRaw(me.personId, { kind: 'photo', id: newId(), gone: true });
    const before = await readTables();
    server.corruptNextPull((response) => {
      const { person } = response;
      return { ...response, person: { ...person, changes: person.changes.toSpliced(2, 1) } };
    });
    await expect(pull()).rejects.toMatchObject(unusable);
    expect(await readTables()).toEqual(before);
  });

  it('a page with a gap writes nothing and rejects', async () => {
    await pushCrawl();
    const before = await readTables();
    server.corruptNextPull((response) => {
      const { person } = response;
      return { ...response, person: { ...person, changes: person.changes.toSpliced(1, 1) } };
    });
    await expect(pull()).rejects.toMatchObject(unusable);
    expect(await readTables()).toEqual(before);

    await pull();
    expect((await positions()).person).toBe(3);
  });

  it("a gap in a crawl's page also keeps the person's page from being written", async () => {
    const crawlId = await pushCrawl();
    await pull();
    await addBea(crawlId);
    server.crawlEnds(crawlId);
    await setName(db, 'Anja');
    await push();
    const before = await readTables();
    server.corruptNextPull((response) => ({
      ...response,
      crawls: response.crawls.map((crawl): ReceivedCrawlFeedResult =>
        crawl.status === 'ok' ? { ...crawl, changes: crawl.changes.toSpliced(1, 1) } : crawl,
      ),
    }));
    await expect(pull()).rejects.toMatchObject(unusable);
    expect(await readTables()).toEqual(before);
  });

  it.each<[string, (page: ReceivedPullResponse['person']) => ReceivedPullResponse['person']]>([
    [
      'does not start after the position asked from',
      (page) => ({ ...page, changes: page.changes.slice(1) }),
    ],
    ['has a position past its last change', (page) => ({ ...page, position: page.position + 1 })],
    ['has a position before its last change', (page) => ({ ...page, position: page.position - 1 })],
  ])("a person's page that %s writes nothing and rejects", async (_name, spoil) => {
    await pushCrawl();
    const before = await readTables();
    server.corruptNextPull((response) => ({ ...response, person: spoil(response.person) }));
    await expect(pull()).rejects.toMatchObject(unusable);
    expect(await readTables()).toEqual(before);
  });

  it.each<[string, (crawl: OkCrawl) => OkCrawl]>([
    [
      'does not start after the position asked from',
      (crawl) => ({ ...crawl, changes: crawl.changes.slice(1) }),
    ],
    ['has another position', (crawl) => ({ ...crawl, position: crawl.position + 1 })],
  ])("a crawl's page that %s writes nothing and rejects", async (_name, spoil) => {
    const crawlId = await pushCrawl();
    await pull();
    await addBea(crawlId);
    server.crawlEnds(crawlId);
    const before = await readTables();
    server.corruptNextPull((response) => ({
      ...response,
      crawls: response.crawls.map((crawl) => (crawl.status === 'ok' ? spoil(crawl) : crawl)),
    }));
    await expect(pull()).rejects.toMatchObject(unusable);
    expect(await readTables()).toEqual(before);
  });

  it('an answer without a crawl that was asked for writes nothing and rejects', async () => {
    const crawlId = await pushCrawl();
    await pull();
    await addBea(crawlId);
    const before = await readTables();
    server.corruptNextPull((response) => ({ ...response, crawls: [] }));
    await expect(pull()).rejects.toMatchObject(unusable);
    expect(await readTables()).toEqual(before);
  });
});

describe('leaving and being removed', () => {
  const live = () => pullFeeds({ database: db, api: server, session, scope: 'live' });
  const readLeft = () => db.all('SELECT id, name, ended_at, left_at FROM crawls');

  // Ana is a plain member of Cita's crawl, let in through her request, and has pulled it all.
  async function inCitasCrawl() {
    await setName(db, 'Ana');
    await push();
    const crawl = server.crawlOf('Cita');
    await session.withToken((token) =>
      server.askToJoin(token, { requestId: newId(), code: crawl.code }),
    );
    const requestId = [...server.requests.keys()].at(-1)!;
    server.answerRequest(requestId, 'let-in');
    await pull();
    return crawl;
  }

  it('a request a plain member may not answer comes as its number: no row, and the feed moves on', async () => {
    const { crawlId } = await inCitasCrawl();
    const before = (await positions())[crawlId]!;
    server.someoneAsks(crawlId, 'Dora');
    server.settingsChange(crawlId, { name: 'Later' });
    await pull();
    expect(await readRequests()).toEqual([]);
    expect(await readCrawls()).toMatchObject([{ name: 'Later' }]);
    expect((await positions())[crawlId]).toBe(before + 2);
    // Any member may answer from now on: the request is written again, and is hers to have.
    server.settingsChange(crawlId, { letsIn: 'members' });
    await pull();
    expect(await readRequests()).toMatchObject([{ name: 'Dora' }]);
    server.settingsChange(crawlId, { letsIn: 'admins' });
    await pull();
    expect(await readRequests()).toEqual([]);
  });

  it('left: the crawl stays, with the time, as it was then; nothing later arrives', async () => {
    const { crawlId } = await inCitasCrawl();
    server.memberLeaves(crawlId, me.personId);
    server.settingsChange(crawlId, { name: 'Later' });
    server.someoneAsks(crawlId, 'Dora');
    await pull();
    expect(await readLeft()).toEqual([
      { id: crawlId, name: null, ended_at: null, left_at: PINNED_TIME },
    ]);
    // Her own going is part of what she holds: she is no longer among the members.
    expect(await memberNames()).toEqual(['Cita']);
    expect(await readRequests()).toEqual([]);
    const held = await positions();
    await pull();
    expect(await positions()).toEqual(held);
    expect(await readLeft()).toMatchObject([{ name: null }]);
  });

  it('left: the poll leaves the crawl alone, and brings its end, which opens the rest', async () => {
    const { crawlId } = await inCitasCrawl();
    server.memberLeaves(crawlId, me.personId);
    await live();
    expect(await readLeft()).toMatchObject([{ left_at: PINNED_TIME, ended_at: null }]);
    server.settingsChange(crawlId, { name: 'Later' });
    const count = requests().length;
    await live();
    expect(requests().slice(count)).toMatchObject([{ crawls: [] }]);

    server.crawlEnds(crawlId);
    await live();
    expect(await readLeft()).toEqual([
      { id: crawlId, name: 'Later', ended_at: PINNED_TIME, left_at: PINNED_TIME },
    ]);
    expect(await readDetails()).toMatchObject([{ crawl_id: crawlId, invite_code: null }]);
  });

  it("the crawl's own record never says the person is back: only their feed's does", async () => {
    const { crawlId } = await inCitasCrawl();
    server.memberLeaves(crawlId, me.personId);
    await pull();
    // The whole of both feeds again, as after a migration: the crawl's records are older than
    // the leaving, and are written over the row.
    await db.run('UPDATE feed_positions SET position = 0');
    await pull();
    expect(await readLeft()).toEqual([
      { id: crawlId, name: null, ended_at: null, left_at: PINNED_TIME },
    ]);
    expect(await memberNames()).toEqual(['Cita']);
  });

  it('let back in: the crawl is on again, read to its end, with her in it', async () => {
    const { crawlId, code } = await inCitasCrawl();
    server.memberLeaves(crawlId, me.personId);
    await pull();
    server.settingsChange(crawlId, { name: 'Later' });
    const requestId = newId();
    await session.withToken((token) => server.askToJoin(token, { requestId, code }));
    await pull();
    expect(await readLeft()).toMatchObject([{ left_at: PINNED_TIME, name: null }]);
    server.answerRequest(requestId, 'let-in');
    await live();
    expect(await readLeft()).toEqual([
      { id: crawlId, name: 'Later', ended_at: null, left_at: null },
    ]);
    expect((await memberNames()).sort()).toEqual(['Ana', 'Cita']);
    const { changes } = (await server
      .pull(await session.withToken(async (t) => t), {
        person: { after: 0 },
        crawls: [{ crawlId, after: 0 }],
      })
      .then((answer) => answer.crawls[0])) as OkCrawl;
    expect((await positions())[crawlId]).toBe(changes.at(-1)!.seq);
  });

  it('the last member: the leave ends the crawl, and the row has both times', async () => {
    const crawlId = await pushCrawl();
    await pull();
    server.memberLeaves(crawlId, me.personId);
    await live();
    expect(await readLeft()).toEqual([
      { id: crawlId, name: null, ended_at: PINNED_TIME, left_at: PINNED_TIME },
    ]);
    expect(await readMembers()).toEqual([]);
    expect(await readDetails()).toMatchObject([{ invite_code: null }]);
  });

  it('removed: nothing of the crawl stays but the notice, and nothing of it is asked for again', async () => {
    const { crawlId } = await inCitasCrawl();
    // Any member lets people in here, so a plain member's device holds the request.
    server.settingsChange(crawlId, { name: 'Stag night', letsIn: 'members' });
    server.someoneAsks(crawlId, 'Dora');
    await pull();
    expect(await readRequests()).toHaveLength(1);
    const started = ((await readCrawls()) as { started_at: string }[])[0]!.started_at;

    server.memberRemoved(crawlId, me.personId);
    await live();
    expect(await readCrawls()).toEqual([]);
    expect(await readMembers()).toEqual([]);
    expect(await readDetails()).toEqual([]);
    expect(await readRequests()).toEqual([]);
    expect(Object.keys(await positions())).toEqual(['person']);
    expect(await readNotices()).toEqual([
      {
        crawl_id: crawlId,
        removed_at: PINNED_TIME,
        crawl_name: 'Stag night',
        crawl_started_at: started,
        closed: 0,
      },
    ]);
    const count = requests().length;
    await pull();
    expect(requests().slice(count)).toMatchObject([{ crawls: [] }]);
  });

  it('a removal read again is the same notice, and a closed one stays closed', async () => {
    const { crawlId } = await inCitasCrawl();
    server.memberRemoved(crawlId, me.personId);
    await pull();
    await db.run('UPDATE removal_notices SET closed = 1');
    await db.run('UPDATE feed_positions SET position = 0');
    await pull();
    expect(await readNotices()).toMatchObject([{ crawl_id: crawlId, closed: 1 }]);
    expect(await readCrawls()).toEqual([]);
  });

  it('removed a second time: a second notice, open', async () => {
    const { crawlId, code } = await inCitasCrawl();
    server.memberRemoved(crawlId, me.personId);
    await pull();
    await db.run('UPDATE removal_notices SET closed = 1');
    const requestId = newId();
    await session.withToken((token) => server.askToJoin(token, { requestId, code }));
    server.answerRequest(requestId, 'let-in');
    await pull();
    expect(await readLeft()).toMatchObject([{ id: crawlId, left_at: null }]);
    server.setServerClockOffset(HOUR);
    server.memberRemoved(crawlId, me.personId);
    await pull();
    expect(await readCrawls()).toEqual([]);
    expect(await readNotices()).toMatchObject([
      { crawl_id: crawlId, removed_at: PINNED_TIME, closed: 1 },
      { crawl_id: crawlId, closed: 0 },
    ]);
  });

  it('a removal record as a newer server could send it is skipped', async () => {
    await inCitasCrawl();
    const before = (await positions()).person!;
    server.deliverRaw(me.personId, { kind: 'removal', id: newId(), record: { crawlId: 7 } });
    await pull();
    expect(await readNotices()).toEqual([]);
    expect((await positions()).person).toBe(before + 1);
  });

  it('a device the server forgot keeps its notices', async () => {
    const { crawlId } = await inCitasCrawl();
    server.memberRemoved(crawlId, me.personId);
    await pull();
    await db.transaction((tx) => forgottenByServer(tx));
    expect(await readNotices()).toHaveLength(1);
  });

  it('a device the server forgot closes the notice of a crawl the person is back in', async () => {
    const { crawlId, code } = await inCitasCrawl();
    server.memberRemoved(crawlId, me.personId);
    await pull();
    const requestId = newId();
    await session.withToken((token) => server.askToJoin(token, { requestId, code }));
    server.answerRequest(requestId, 'let-in');
    await pull();
    expect(await readNotices()).toMatchObject([{ closed: 0 }]);
    // Hidden while the crawl is held. The new person's pull takes the crawl away, with no
    // removal: the old notice must not show again.
    await db.transaction((tx) => forgottenByServer(tx));
    expect(await readNotices()).toMatchObject([{ crawl_id: crawlId, closed: 1 }]);
  });

  it('removed: the request that let the person in goes too', async () => {
    const { crawlId } = await inCitasCrawl();
    expect(await readMyRequest()).toMatchObject([{ crawl_id: crawlId, status: 'let-in' }]);
    server.memberRemoved(crawlId, me.personId);
    await pull();
    expect(await readMyRequest()).toEqual([]);
  });

  it('removed: a request that waits for the same crawl stays', async () => {
    const { crawlId } = await inCitasCrawl();
    server.memberRemoved(crawlId, me.personId);
    // As when the person asks again before the removal is pulled: the row is the new request's.
    await db.run("UPDATE my_join_request SET status = 'waiting'");
    await pull();
    expect(await readMyRequest()).toMatchObject([{ crawl_id: crawlId, status: 'waiting' }]);
  });

  it('a left crawl that ends between two requests of one pull is read to its end', async () => {
    const { crawlId } = await inCitasCrawl();
    server.memberLeaves(crawlId, me.personId);
    server.settingsChange(crawlId, { name: 'Later' });
    // The first answer reads the crawl as far as the leaver may; the crawl ends before the second.
    let answers = 0;
    const api: SyncApi = {
      ...server,
      pull: async (token, request) => {
        const answer = await server.pull(token, request);
        if (++answers > 1) return answer;
        server.crawlEnds(crawlId);
        return { ...answer, person: { ...answer.person, more: true } };
      },
    };
    await pull(api);
    expect(await readLeft()).toEqual([
      { id: crawlId, name: 'Later', ended_at: PINNED_TIME, left_at: PINNED_TIME },
    ]);
    expect(await readDetails()).toMatchObject([{ crawl_id: crawlId, invite_code: null }]);
  });

  // After an update the person's feed is read again from its first change, over the rows that
  // are there. Its older records say what was true once: "in the crawl" of a crawl the person has
  // left since, or was removed from. When the newer record is on a later page, nothing of the
  // earlier pages may show before it is there.
  describe("the person's feed read again over several pages", () => {
    // Every state of the crawls table that anything reading the database could have seen.
    function watchCrawls() {
      const seen: Promise<unknown[]>[] = [];
      const stop = db.onChange((tables) => {
        if (tables.has('crawls')) seen.push(readLeft());
      });
      return async () => {
        stop();
        return Promise.all(seen);
      };
    }

    // Answers the first `good` pull requests, and then none.
    const failingAfter = (good: number): SyncApi => {
      let count = 0;
      return {
        ...server,
        pull: async (token, request) => {
          if (++count > good) throw new ApiUnreachableError('no answer');
          return server.pull(token, request);
        },
      };
    };

    const fromTheStart = async () => {
      await db.run("UPDATE feed_positions SET position = 0 WHERE feed = 'person'");
      // The record that let her in and the one that says she went are on different pages.
      server.setPageSize(2);
    };

    it('left: the crawl never counts as on between two answers', async () => {
      const { crawlId } = await inCitasCrawl();
      server.memberLeaves(crawlId, me.personId);
      await pull();
      const left = [{ id: crawlId, name: null, ended_at: null, left_at: PINNED_TIME }];
      expect(await readLeft()).toEqual(left);

      await fromTheStart();
      const seen = watchCrawls();
      await pull();
      for (const state of await seen()) expect(state).toEqual(left);
      expect(await readLeft()).toEqual(left);
      expect(requests().at(-1)!.person.after).toBeGreaterThan(0);
    });

    it('left: a pull that fails between two answers leaves the crawl left', async () => {
      const { crawlId } = await inCitasCrawl();
      server.memberLeaves(crawlId, me.personId);
      await pull();
      const held = await positions();

      await fromTheStart();
      await expect(pull(failingAfter(1))).rejects.toThrow(ApiUnreachableError);
      expect(await readLeft()).toEqual([
        { id: crawlId, name: null, ended_at: null, left_at: PINNED_TIME },
      ]);
      // Nothing of the read is kept: the next pull starts it again, and ends where it was.
      expect((await positions()).person).toBe(0);
      await pull();
      expect(await positions()).toEqual(held);
      expect(await readLeft()).toMatchObject([{ left_at: PINNED_TIME }]);
    });

    it('removed: the crawl is never back between two answers', async () => {
      const { crawlId } = await inCitasCrawl();
      server.memberRemoved(crawlId, me.personId);
      await pull();
      expect(await readCrawls()).toEqual([]);
      const notices = await readNotices();

      await fromTheStart();
      const seen = watchCrawls();
      await pull();
      for (const state of await seen()) expect(state).toEqual([]);
      expect(await readCrawls()).toEqual([]);
      expect(await readNotices()).toEqual(notices);
      expect(Object.keys(await positions())).toEqual(['person']);
      // It was a read over several pages.
      expect(requests().at(-1)!.person.after).toBeGreaterThan(0);
    });

    it('no crawl is asked for while pages are kept aside, and its feed is read after them', async () => {
      const { crawlId } = await inCitasCrawl();
      server.memberLeaves(crawlId, me.personId);
      await pull();
      const end = await positions();
      expect(end[crawlId]).toBeGreaterThan(2);

      await fromTheStart();
      // The crawl's own feed has more than one page left too.
      await db.run('UPDATE feed_positions SET position = 0 WHERE feed = ?', [crawlId]);
      const before = requests().length;
      await pull();
      const made = requests().slice(before);
      const aside = made.filter(({ person }) => person.after > 0 && person.after < end.person!);
      expect(made[0]!.crawls).toEqual([{ crawlId, after: 0 }]);
      expect(aside.length).toBeGreaterThan(0);
      for (const request of aside) expect(request.crawls).toEqual([]);
      expect(await positions()).toEqual(end);
    });

    it('a feed that started again is read whole too, wherever the device was in it', async () => {
      const { crawlId } = await inCitasCrawl();
      server.memberLeaves(crawlId, me.personId);
      await pull();
      const left = [{ id: crawlId, name: null, ended_at: null, left_at: PINNED_TIME }];
      const end = await positions();
      server.setPageSize(2);
      // The device is at the feed's end, and the server answers from 1: its feed is another,
      // with the same changes. The first page of it has the crawl as on, and more follows.
      let isAsked = false;
      const api: SyncApi = {
        ...server,
        pull: async (token, request) => {
          if (isAsked || request.person.after !== end.person) return server.pull(token, request);
          isAsked = true;
          return server.pull(token, { ...request, person: { after: 0 } });
        },
      };
      const seen = watchCrawls();
      await pull(api);
      for (const state of await seen()) expect(state).toEqual(left);
      expect(await readLeft()).toEqual(left);
      expect(await positions()).toEqual(end);
      expect(requests().at(-1)!.person.after).toBeGreaterThan(0);
    });

    it('a feed that started again with nothing on it drops the pages kept aside', async () => {
      const { crawlId } = await inCitasCrawl();
      server.memberRemoved(crawlId, me.personId);
      await pull();
      expect(await readCrawls()).toEqual([]);
      await fromTheStart();
      let kept: string[] = [];
      const api: SyncApi = {
        ...server,
        pull: async (token, request) => {
          if (request.person.after >= 4) {
            return { person: { changes: [], position: 0, more: false }, crawls: [] };
          }
          const answer = await server.pull(token, request);
          kept = [
            ...kept,
            ...answer.person.changes.map((change) => ('kind' in change ? change.kind : 'skipped')),
          ];
          return answer;
        },
      };
      await pull(api);
      expect(await positions()).toEqual({ person: 0 });
      // Nothing of the pages kept aside was written: they had her in the crawl.
      expect(kept).toContain('crawl');
      expect(await readCrawls()).toEqual([]);
    });

    it('removed: a pull that fails between two answers does not bring the crawl back', async () => {
      const { crawlId } = await inCitasCrawl();
      server.memberRemoved(crawlId, me.personId);
      await pull();

      await fromTheStart();
      await expect(pull(failingAfter(1))).rejects.toThrow(ApiUnreachableError);
      expect(await readCrawls()).toEqual([]);
      expect(await readMembers()).toEqual([]);
      expect(Object.keys(await positions())).toEqual(['person']);
    });

    it('let back in: the crawl is on at the end, and its feed is read', async () => {
      const { crawlId, code } = await inCitasCrawl();
      server.memberLeaves(crawlId, me.personId);
      await pull();
      const requestId = newId();
      await session.withToken((token) => server.askToJoin(token, { requestId, code }));
      server.answerRequest(requestId, 'let-in');

      await fromTheStart();
      await pull();
      expect(await readLeft()).toMatchObject([{ id: crawlId, left_at: null, ended_at: null }]);
      expect((await memberNames()).sort()).toEqual(['Ana', 'Cita']);
    });

    it('a server that starts its feed again in the middle of the read is followed from 1', async () => {
      const { crawlId } = await inCitasCrawl();
      server.memberRemoved(crawlId, me.personId);
      await fromTheStart();
      const api: SyncApi = {
        ...server,
        pull: async (token, request) => {
          const answer = await server.pull(token, request);
          // Three pages are kept aside, the third with the crawl's gone. Then the server's feed
          // is another: one change, numbered 1.
          if (request.person.after !== 6) return answer;
          const [first] = (await server.pull(token, { person: { after: 0 }, crawls: [] })).person
            .changes;
          return { person: { changes: [first!], position: 1, more: false }, crawls: [] };
        },
      };
      // The crawl's own feed is closed to her; this is about the person's pages alone.
      await db.run('DELETE FROM feed_positions WHERE feed = ?', [crawlId]);
      await pull(api);
      expect(requests().map(({ person }) => person.after)).toContain(6);
      expect(await positions()).toEqual({ person: 1 });
      // Nothing of the pages kept aside was written: the crawl they take away is still here.
      expect(await readCrawls()).toHaveLength(1);
      expect(await readNotices()).toEqual([]);
    });
  });

  // A crawl's own feed read from its first change has its older records too: a member who is an
  // admin now as none, a request that was answered as one that waits. Over several pages nothing
  // of the earlier ones may show before the last is there.
  describe("a crawl's feed read from its start over several pages", () => {
    // Every state of a table that anything reading the database could have seen.
    function watch<T>(table: string, read: () => Promise<T>) {
      const seen: Promise<T>[] = [];
      const stop = db.onChange((tables) => {
        if (tables.has(table)) seen.push(read());
      });
      return async () => {
        stop();
        return Promise.all(seen);
      };
    }

    const readRoles = () =>
      db.all('SELECT name, is_admin FROM crawl_members ORDER BY joined_at, name');

    const crawlsFromTheStart = async () => {
      await db.run("UPDATE feed_positions SET position = 0 WHERE feed <> 'person'");
      server.setPageSize(2);
    };

    // Answers the first `good` pull requests, and then none.
    const failingAfter = (good: number): SyncApi => {
      let count = 0;
      return {
        ...server,
        pull: async (token, request) => {
          if (++count > good) throw new ApiUnreachableError('no answer');
          return server.pull(token, request);
        },
      };
    };

    it('read again: a member who was made an admin is never shown as none', async () => {
      const { crawlId } = await inCitasCrawl();
      server.memberMadeAdmin(crawlId, me.personId);
      await pull();
      const roles = await readRoles();
      expect(roles).toEqual([
        { name: 'Ana', is_admin: 1 },
        { name: 'Cita', is_admin: 1 },
      ]);
      const held = await positions();

      await crawlsFromTheStart();
      const seen = watch('crawl_members', readRoles);
      const before = requests().length;
      await pull();
      const states = await seen();
      expect(states.length).toBeGreaterThan(0);
      for (const state of states) expect(state).toEqual(roles);
      expect(await positions()).toEqual(held);
      // The feed did take more than one answer.
      const asked = requests()
        .slice(before)
        .map(({ crawls }) => crawls[0]?.after);
      expect(asked.slice(0, 3)).toEqual([0, 2, 4]);
    });

    it('read again: a request that was answered never shows again', async () => {
      const { crawlId } = await inCitasCrawl();
      // Any member lets people in here, so a plain member's device holds the request.
      server.settingsChange(crawlId, { letsIn: 'members' });
      const dora = server.someoneAsks(crawlId, 'Dora');
      await pull();
      expect(await readRequests()).toHaveLength(1);
      server.answerRequest(dora.requestId, 'decline');
      await pull();
      expect(await readRequests()).toEqual([]);

      await crawlsFromTheStart();
      const seen = watch('crawl_join_requests', readRequests);
      await pull();
      const states = await seen();
      expect(states.length).toBeGreaterThan(0);
      for (const state of states) expect(state).toEqual([]);
      expect(await readRequests()).toEqual([]);
    });

    it('a feed that started again below the stored position is read whole, over several pages', async () => {
      const { crawlId } = await inCitasCrawl();
      server.memberMadeAdmin(crawlId, me.personId);
      await pull();
      const roles = await readRoles();
      const held = await positions();

      // As after a server that started the crawl's feed again: the device is ahead of its end.
      await db.run('UPDATE feed_positions SET position = 99 WHERE feed = ?', [crawlId]);
      server.setPageSize(2);
      const seen = watch('feed_positions', positions);
      const before = requests().length;
      await pull();
      const asked = requests()
        .slice(before)
        .map(({ crawls }) => crawls[0]?.after);
      expect(asked.slice(0, 3)).toEqual([99, 2, 4]);
      expect(asked.length).toBeLessThan(10);
      // The stored position goes from the old one to the feed's end in one step.
      expect([...new Set((await seen()).map((state) => state[crawlId]))]).toEqual([
        99,
        held[crawlId],
      ]);
      expect(await readRoles()).toEqual(roles);
      expect(await positions()).toEqual(held);
    });

    it('a crawl that answers unavailable while pages are kept aside is dropped, with them', async () => {
      const { crawlId } = await inCitasCrawl();
      await crawlsFromTheStart();
      let count = 0;
      const api: SyncApi = {
        ...server,
        pull: async (token, request) => {
          const answer = await server.pull(token, request);
          if (++count !== 2) return answer;
          return { ...answer, crawls: [{ crawlId, status: 'unavailable' as const }] };
        },
      };
      await pull(api);
      expect(await readCrawls()).toEqual([]);
      expect(await readMembers()).toEqual([]);
      expect(Object.keys(await positions())).toEqual(['person']);
    });

    it('a pull that fails between two answers leaves the crawl as it was', async () => {
      const { crawlId } = await inCitasCrawl();
      server.memberMadeAdmin(crawlId, me.personId);
      await pull();
      const roles = await readRoles();
      const held = await positions();

      await crawlsFromTheStart();
      await expect(pull(failingAfter(2))).rejects.toThrow(ApiUnreachableError);
      expect(await readRoles()).toEqual(roles);
      // Nothing of the read is kept: the next pull starts it again, and ends where it was.
      expect((await positions())[crawlId]).toBe(0);
      await pull();
      expect(await readRoles()).toEqual(roles);
      expect(await positions()).toEqual(held);
    });

    it('a first read: the members show together, as they are now', async () => {
      await setName(db, 'Ana');
      await push();
      const crawl = server.crawlOf('Cita');
      const bea = await addBea(crawl.crawlId);
      await session.withToken((token) =>
        server.askToJoin(token, { requestId: newId(), code: crawl.code }),
      );
      server.answerRequest([...server.requests.keys()].at(-1)!, 'let-in');
      server.memberLeaves(crawl.crawlId, bea);

      server.setPageSize(2);
      const seen = watch('crawl_members', memberNames);
      await pull();
      const states = await seen();
      expect(states.length).toBeGreaterThan(0);
      for (const state of states) expect([...state].sort()).toEqual(['Ana', 'Cita']);
    });

    it('two crawls are each written with their own last page', async () => {
      const own = await pushCrawl();
      await pull();
      server.crawlEnds(own);
      const { crawlId } = await inCitasCrawl();
      server.memberMadeAdmin(crawlId, me.personId);
      for (let i = 0; i < 6; i++) server.deliver(crawlId, memberOf(crawlId, me.personId, 'Ana'));
      await pull();
      const before = await readTables();
      expect(before.positions[own]).toBeLessThan(before.positions[crawlId]!);

      await crawlsFromTheStart();
      const seen = watch('feed_positions', positions);
      await pull();
      // Each feed's position goes from 0 to its end in one step, the shorter feed's first. (Every
      // answer writes the person's position, so a state is seen more than once.)
      const steps = (await seen()).map((state) => `${state[own]} ${state[crawlId]}`);
      expect([...new Set(steps)]).toEqual([
        '0 0',
        `${before.positions[own]} 0`,
        `${before.positions[own]} ${before.positions[crawlId]}`,
      ]);
      const byName = (rows: unknown[]) => rows.map((row) => JSON.stringify(row)).sort();
      const after = await readTables();
      expect(byName(after.members)).toEqual(byName(before.members));
      expect(byName(after.crawls)).toEqual(byName(before.crawls));
    });

    it('the person is removed while pages are kept aside: nothing of them is written', async () => {
      const { crawlId } = await inCitasCrawl();
      for (let i = 0; i < 6; i++) server.deliver(crawlId, memberOf(crawlId, me.personId, 'Anja'));
      await pull();
      const roles = await readRoles();

      await crawlsFromTheStart();
      let count = 0;
      const api: SyncApi = {
        ...server,
        pull: async (token, request) => {
          const answer = await server.pull(token, request);
          if (++count === 2) server.memberRemoved(crawlId, me.personId);
          return answer;
        },
      };
      const seen = watch('crawl_members', readRoles);
      await pull(api);
      const states = await seen();
      for (const state of states) expect([roles, []]).toContainEqual(state);
      expect(await readCrawls()).toEqual([]);
      expect(await readMembers()).toEqual([]);
      expect(await readNotices()).toHaveLength(1);
      expect(Object.keys(await positions())).toEqual(['person']);
    });

    it('a feed too long to keep aside is written when the room is used up, then page by page', async () => {
      const crawlId = await pushCrawl();
      const pages = HELD_CHANGES_MAX / FEED_PAGE_SIZE;
      // The feed has three changes already. Two pages more than there is room for, and a bit.
      const extra = HELD_CHANGES_MAX + 2 * FEED_PAGE_SIZE;
      for (let i = 0; i < extra; i++) {
        server.deliver(crawlId, memberOf(crawlId, me.personId, `Ana ${i}`));
      }
      const seen = watch('feed_positions', positions);
      await pull();
      const written = [...new Set((await seen()).map((state) => state[crawlId]))];
      expect(written).toEqual([
        0,
        (pages + 1) * FEED_PAGE_SIZE,
        (pages + 2) * FEED_PAGE_SIZE,
        extra + 3,
      ]);
      expect(await memberNames()).toEqual([`Ana ${extra - 1}`]);
    });
  });

  it("the person's record leaves the crawl's name alone and ends the wait for its start", async () => {
    const { crawlId } = await inCitasCrawl();
    server.settingsChange(crawlId, { name: 'Later' });
    await pull();
    await db.run("UPDATE crawls SET pending_action_id = 'an-action'");
    // Only the person's feed again: its record of the crawl is older than the name.
    await db.run("UPDATE feed_positions SET position = 0 WHERE feed = 'person'");
    await pull();
    expect(await db.all('SELECT name, pending_action_id FROM crawls')).toEqual([
      { name: 'Later', pending_action_id: null },
    ]);
  });
});

describe('places and check-ins', () => {
  type PlaceRow = {
    id: string;
    crawl_id: string;
    name: string;
    accuracy_m: number | null;
    same_as: string | null;
    pending_action_id: string | null;
  };
  type CheckInRow = {
    id: string;
    crawl_id: string;
    place_id: string;
    person_id: string | null;
    name: string | null;
    happened_at: string;
    pending_action_id: string | null;
  };
  type EntryRow = {
    id: string;
    type: string;
    crawl_id: string | null;
    status: string;
    first_sent_at: string | null;
  };

  const live = () => pullFeeds({ database: db, api: server, session, scope: 'live' });
  const readPlaces = () => db.all<PlaceRow>('SELECT * FROM crawl_places ORDER BY rowid');
  const readCheckIns = () => db.all<CheckInRow>('SELECT * FROM check_ins ORDER BY rowid');
  const readOutbox = () =>
    db.all<EntryRow>('SELECT id, type, crawl_id, status, first_sent_at FROM outbox ORDER BY seq');
  const typed = (name: string) => ({ name, position: null });
  const place = (name: string) => ({ id: newId(), name, lat: 46.05, lng: 14.5 });
  const markSent = (actionId: string) =>
    db.run('UPDATE outbox SET first_sent_at = ? WHERE id = ?', [PINNED_TIME, actionId]);
  const checkInEntries = async () =>
    (await readOutbox()).filter(({ type }) => type === 'check-in').map(({ id }) => id);

  // Ana is a plain member of Cita's crawl, let in through her request, and has pulled it all.
  async function inCitasCrawl() {
    await setName(db, 'Ana');
    await push();
    const crawl = server.crawlOf('Cita');
    const requestId = newId();
    await session.withToken((token) => server.askToJoin(token, { requestId, code: crawl.code }));
    server.answerRequest(requestId, 'let-in');
    await pull();
    return crawl;
  }

  describe('what arrives', () => {
    it("another member's check-in is stored with its place, as the records have them", async () => {
      const crawlId = await pushCrawl();
      await pull();
      const mari = place('Pri Mari');
      const checkInId = server.someoneChecksIn(crawlId, 'Bea', mari);
      await live();
      const [bea] = [...server.members.get(crawlId)!.keys()].filter((id) => id !== me.personId);
      expect(await readPlaces()).toEqual([
        {
          id: mari.id,
          crawl_id: crawlId,
          name: 'Pri Mari',
          lat: 46.05,
          lng: 14.5,
          accuracy_m: null,
          source: 'user',
          source_id: null,
          same_as: null,
          same_as_check_in_id: null,
          pending_action_id: null,
        },
      ]);
      expect(await readCheckIns()).toEqual([
        {
          id: checkInId,
          crawl_id: crawlId,
          place_id: mari.id,
          person_id: bea,
          name: 'Bea',
          happened_at: PINNED_TIME,
          pending_action_id: null,
        },
      ]);
      expect(await memberNames()).toEqual(['Ana', 'Bea']);
      // The member, the place and the check-in.
      expect(await positions()).toEqual({ person: 3, [crawlId]: 6 });
    });

    it('a place with no position, and a second check-in at a place the crawl has', async () => {
      const crawlId = await pushCrawl();
      const mari = { id: newId(), name: 'Pri Mari', lat: null, lng: null };
      const first = server.someoneChecksIn(crawlId, 'Bea', mari);
      const second = server.someoneChecksIn(crawlId, 'Ana', { ...mari, name: 'Ignored' });
      await pull();
      expect(await readPlaces()).toMatchObject([{ id: mari.id, name: 'Pri Mari', lat: null }]);
      expect(await readCheckIns()).toMatchObject([
        { id: first, place_id: mari.id, name: 'Bea' },
        { id: second, place_id: mari.id, person_id: me.personId, name: 'Ana' },
      ]);
    });

    it('a later record replaces the row whole: a merge mark, a check-in moved to another place', async () => {
      const crawlId = await pushCrawl();
      const mari = place('Pri Mari');
      const daktari = place('Daktari');
      const first = server.someoneChecksIn(crawlId, 'Bea', mari);
      const second = server.someoneChecksIn(crawlId, 'Bea', daktari);
      await pull();
      const [row] = await readCheckIns();

      // As a later slice's server writes them: the place marked as the same as another, by a
      // check-in, and the first check-in at another place.
      server.deliverRaw(crawlId, {
        kind: 'place',
        id: daktari.id,
        record: {
          id: daktari.id,
          crawlId,
          name: 'Daktari',
          lat: null,
          lng: null,
          source: 'user',
          sourceId: null,
          sameAs: mari.id,
          sameAsCheckInId: second,
        },
      });
      server.deliverRaw(crawlId, {
        kind: 'check-in',
        id: first,
        record: {
          id: first,
          crawlId,
          placeId: daktari.id,
          personId: row!.person_id,
          name: 'Beatrice',
          happenedAt: later(5 * MINUTE),
        },
      });
      await pull();

      expect(await db.all('SELECT * FROM crawl_places WHERE id = ?', [daktari.id])).toEqual([
        {
          id: daktari.id,
          crawl_id: crawlId,
          name: 'Daktari',
          lat: null,
          lng: null,
          accuracy_m: null,
          source: 'user',
          source_id: null,
          same_as: mari.id,
          same_as_check_in_id: second,
          pending_action_id: null,
        },
      ]);
      expect(await db.all('SELECT * FROM check_ins WHERE id = ?', [first])).toEqual([
        { ...row, place_id: daktari.id, name: 'Beatrice', happened_at: later(5 * MINUTE) },
      ]);
      expect(await readPlaces()).toHaveLength(2);
      expect(await readCheckIns()).toHaveLength(2);
    });

    it("my own check-in: the server's record replaces the waiting rows whole, with the server's time", async () => {
      server.setServerClockOffset(HOUR);
      const crawlId = await pushCrawl();
      await pull();
      const checkInId = await checkIn(db, {
        crawlId,
        place: { name: 'Pri Mari', position: { lat: 46.05, lng: 14.5, accuracyM: 12 } },
      });
      const [actionId] = await checkInEntries();
      expect(await readCheckIns()).toMatchObject([
        { id: checkInId, happened_at: PINNED_TIME, pending_action_id: actionId },
      ]);
      expect(await readPlaces()).toMatchObject([{ accuracy_m: 12, pending_action_id: actionId }]);

      // The server takes it, and its answer is lost: the entry still waits.
      server.failNext('push', new ApiUnreachableError('lost'), { afterApplying: true });
      await expect(push()).rejects.toThrow(ApiUnreachableError);
      const [held] = server.checkInsOf(crawlId);
      expect(held).toMatchObject({ id: checkInId, happenedAt: later(HOUR) });

      await pull();
      expect(await readCheckIns()).toEqual([
        {
          id: checkInId,
          crawl_id: crawlId,
          place_id: held!.placeId,
          person_id: me.personId,
          name: 'Ana',
          happened_at: later(HOUR),
          pending_action_id: null,
        },
      ]);
      // The place is the server's now: what the device alone knew of it is gone with the row.
      expect(await readPlaces()).toMatchObject([
        { id: held!.placeId, name: 'Pri Mari', accuracy_m: null, pending_action_id: null },
      ]);
      // The pull answers nothing for the outbox: the entry waits for the push to be answered.
      expect(await readOutbox()).toMatchObject([{ id: actionId, status: 'waiting' }]);
      await push();
      expect(await readOutbox()).toEqual([]);
      expect(await readCheckIns()).toMatchObject([{ happened_at: later(HOUR) }]);
    });

    it('a check-in that was undone is gone, and its place stays', async () => {
      const crawlId = await pushCrawl();
      const mari = place('Pri Mari');
      const first = server.someoneChecksIn(crawlId, 'Bea', mari);
      const second = server.someoneChecksIn(crawlId, 'Bea', mari);
      await pull();
      expect(await readCheckIns()).toHaveLength(2);
      server.checkInUndone(first);
      await pull();
      expect(await readCheckIns()).toMatchObject([{ id: second }]);
      expect(await readPlaces()).toMatchObject([{ id: mari.id }]);
      // Undone before the device ever read it: it comes and goes in one page.
      const third = server.someoneChecksIn(crawlId, 'Bea', mari);
      server.checkInUndone(third);
      await pull();
      expect(await readCheckIns()).toMatchObject([{ id: second }]);
    });

    it("a deleted person's check-in is stored as nobody's", async () => {
      const crawlId = await pushCrawl();
      const mari = place('Pri Mari');
      const checkInId = server.someoneChecksIn(crawlId, 'Bea', mari);
      await pull();
      expect(await readCheckIns()).toMatchObject([{ name: 'Bea' }]);
      // As "Delete my data" writes it again.
      server.deliverRaw(crawlId, {
        kind: 'check-in',
        id: checkInId,
        record: {
          id: checkInId,
          crawlId,
          placeId: mari.id,
          personId: null,
          name: null,
          happenedAt: PINNED_TIME,
        },
      });
      await pull();
      expect(await readCheckIns()).toEqual([
        {
          id: checkInId,
          crawl_id: crawlId,
          place_id: mari.id,
          person_id: null,
          name: null,
          happened_at: PINNED_TIME,
          pending_action_id: null,
        },
      ]);
    });

    it('a record, or a gone, whose ID the device holds for another crawl changes nothing', async () => {
      const first = await pushCrawl();
      const mari = place('Pri Mari');
      const checkInId = server.someoneChecksIn(first, 'Bea', mari);
      server.crawlEnds(first);
      await pull();
      const second = await startCrawl(db);
      await push();
      await pull();
      const before = { places: await readPlaces(), checkIns: await readCheckIns() };
      expect(before.places).toMatchObject([{ id: mari.id, crawl_id: first }]);
      expect(before.checkIns).toMatchObject([{ id: checkInId, crawl_id: first }]);
      const position = (await positions())[second]!;

      // As no server should send them: IDs are taken over all crawls.
      server.deliverRaw(second, {
        kind: 'place',
        id: mari.id,
        record: {
          id: mari.id,
          crawlId: second,
          name: 'Moved',
          lat: null,
          lng: null,
          source: 'user',
          sourceId: null,
          sameAs: null,
          sameAsCheckInId: null,
        },
      });
      server.deliverRaw(second, {
        kind: 'check-in',
        id: checkInId,
        record: {
          id: checkInId,
          crawlId: second,
          placeId: mari.id,
          personId: me.personId,
          name: 'Ana',
          happenedAt: later(MINUTE),
        },
      });
      server.deliverRaw(second, { kind: 'check-in', id: checkInId, gone: true });
      await pull();

      expect(await readPlaces()).toEqual(before.places);
      expect(await readCheckIns()).toEqual(before.checkIns);
      // They are read and passed over: the feed moves on.
      expect((await positions())[second]).toBe(position + 3);
    });

    it('read again from the start of the feeds, the rows end as they were', async () => {
      const crawlId = await pushCrawl();
      const mari = place('Pri Mari');
      const undone = server.someoneChecksIn(crawlId, 'Bea', mari);
      server.someoneChecksIn(crawlId, 'Bea', place('Daktari'));
      server.checkInUndone(undone);
      await pull();
      await checkIn(db, { crawlId, place: typed('pri mari') });
      await push();
      await pull();
      const before = { places: await readPlaces(), checkIns: await readCheckIns() };
      expect(before.places).toHaveLength(2);
      expect(before.checkIns.map(({ name }) => name)).toEqual(['Bea', 'Ana']);

      await db.run('UPDATE feed_positions SET position = 0');
      server.setPageSize(2);
      await pull();
      const byId = <T extends { id: string }>(rows: T[]) =>
        [...rows].sort((a, b) => a.id.localeCompare(b.id));
      expect(byId(await readPlaces())).toEqual(byId(before.places));
      expect(byId(await readCheckIns())).toEqual(byId(before.checkIns));
    });
  });

  describe('a crawl that goes takes what was not sent into it (rule 9)', () => {
    // In Cita's crawl Ana has three check-ins that wait: one at a place of her own that was sent
    // once, one at another place of her own, and one at a place the server has. A new name waits
    // too, and so does a check-in into another crawl.
    async function withUnsent() {
      const { crawlId } = await inCitasCrawl();
      const union = place('Union');
      server.someoneChecksIn(crawlId, 'Cita', union);
      await pull();
      await checkIn(db, { crawlId, place: typed('Pri Mari') });
      await checkIn(db, { crawlId, place: typed('Daktari') });
      await checkIn(db, { crawlId, place: { placeId: union.id } });
      const [sentOnce] = await checkInEntries();
      await markSent(sentOnce!);
      await setName(db, 'Anja');

      const other = newId();
      const action: Action = {
        id: newId(),
        type: 'check-in',
        happenedAt: PINNED_TIME,
        crawlId: other,
        checkInId: newId(),
        place: { id: newId(), name: 'Elsewhere', lat: null, lng: null, accuracyM: null },
        after: null,
      };
      await db.transaction(async (tx) => {
        await tx.run('INSERT INTO crawls (id, started_at, ended_at) VALUES (?, ?, ?)', [
          other,
          PINNED_TIME,
          PINNED_TIME,
        ]);
        await tx.run(
          `INSERT INTO crawl_places (id, crawl_id, name, source, pending_action_id)
           VALUES (?, ?, 'Elsewhere', 'user', ?)`,
          [action.place.id, other, action.id],
        );
        await tx.run(
          `INSERT INTO check_ins (id, crawl_id, place_id, person_id, name, happened_at, pending_action_id)
           VALUES (?, ?, ?, ?, 'Ana', ?, ?)`,
          [action.checkInId, other, action.place.id, me.personId, PINNED_TIME, action.id],
        );
        await enqueue(tx, action);
      });

      expect(await readCheckIns()).toHaveLength(5);
      expect(await readPlaces()).toHaveLength(4);
      expect(await readOutbox()).toMatchObject([
        { type: 'check-in', crawl_id: crawlId, first_sent_at: PINNED_TIME },
        { type: 'check-in', crawl_id: crawlId, first_sent_at: null },
        { type: 'check-in', crawl_id: crawlId, first_sent_at: null },
        { type: 'set-name', crawl_id: null },
        { type: 'check-in', crawl_id: other },
      ]);
      return { crawlId, other, otherAction: action };
    }

    // Whether the crawl is there, and how much of it waits, at every moment anything reading
    // the database could have seen.
    function watchCrawl(crawlId: string) {
      const seen: Promise<{ hasCrawl: boolean; entries: number; rows: number }>[] = [];
      const count = async (sql: string) =>
        (await db.get<{ n: number }>(`SELECT count(*) AS n FROM ${sql}`, [crawlId]))!.n;
      const stop = db.onChange(() => {
        seen.push(
          (async () => ({
            hasCrawl: (await count('crawls WHERE id = ?')) === 1,
            entries: await count('outbox WHERE crawl_id = ?'),
            rows:
              (await count('check_ins WHERE crawl_id = ?')) +
              (await count('crawl_places WHERE crawl_id = ?')),
          }))(),
        );
      });
      return async () => {
        stop();
        return Promise.all(seen);
      };
    }

    it.each<[string, (crawlId: string) => void, number]>([
      ['the person was removed', (crawlId) => server.memberRemoved(crawlId, me.personId), 1],
      [
        "the crawl's feed answers unavailable",
        (crawlId) => server.dropFromCrawl(me.personId, crawlId),
        0,
      ],
      [
        'the crawl is gone from its own feed',
        (crawlId) => server.deliverGone(crawlId, 'crawl', crawlId),
        0,
      ],
    ])(
      '%s: her check-ins, one sent once too, their places and their entries go with the crawl, in one step',
      async (_name, goes, notices) => {
        const { crawlId, other, otherAction } = await withUnsent();
        goes(crawlId);
        const seen = watchCrawl(crawlId);
        await pull();
        const states = await seen();

        expect(await readCrawls()).toMatchObject([{ id: other }]);
        expect(await readMembers()).toEqual([]);
        expect(await readCheckIns()).toMatchObject([
          { id: otherAction.checkInId, crawl_id: other, pending_action_id: otherAction.id },
        ]);
        expect(await readPlaces()).toMatchObject([
          { id: otherAction.place.id, crawl_id: other, pending_action_id: otherAction.id },
        ]);
        // The name is the person's, and the other crawl's check-in is that crawl's.
        expect(await readOutbox()).toMatchObject([
          { type: 'set-name', crawl_id: null, status: 'waiting' },
          { id: otherAction.id, type: 'check-in', crawl_id: other, status: 'waiting' },
        ]);
        expect(await readOutbox()).toHaveLength(2);
        expect(await readMe()).toMatchObject({ name: 'Anja' });
        expect(await readNotices()).toHaveLength(notices);
        expect(Object.keys(await positions())).toEqual(['person']);

        // Never a crawl that is gone with something still waiting to be sent into it.
        expect(states.length).toBeGreaterThan(0);
        for (const state of states) {
          expect(state).toEqual(
            state.hasCrawl
              ? { hasCrawl: true, entries: 3, rows: 7 }
              : { hasCrawl: false, entries: 0, rows: 0 },
          );
        }
      },
    );

    it('removed, seen by the poll: the same, and the next push has nothing of the crawl to send', async () => {
      const { crawlId, otherAction } = await withUnsent();
      server.memberRemoved(crawlId, me.personId);
      await live();
      expect((await readOutbox()).map(({ id, type }) => [type, id])).toEqual([
        ['set-name', expect.any(String)],
        ['check-in', otherAction.id],
      ]);
      expect(await db.all('SELECT 1 FROM check_ins WHERE crawl_id = ?', [crawlId])).toEqual([]);
      expect(await db.all('SELECT 1 FROM crawl_places WHERE crawl_id = ?', [crawlId])).toEqual([]);

      const before = server.calls.length;
      await push();
      const sent = server.calls
        .slice(before)
        .filter(({ call }) => call === 'push')
        .flatMap(({ body }) => (body as { actions: { crawlId?: string }[] }).actions);
      expect(sent.length).toBeGreaterThan(0);
      expect(sent.filter((action) => action.crawlId === crawlId)).toEqual([]);
    });

    it('removed while the pages of her own feed are kept aside, when no crawl is asked for: what waited still goes', async () => {
      const { crawlId } = await inCitasCrawl();
      await checkIn(db, { crawlId, place: typed('Pri Mari') });
      await db.run("UPDATE feed_positions SET position = 0 WHERE feed = 'person'");
      server.setPageSize(2);
      // The first answer has her in the crawl, and the crawl's feed with it. Then she is removed:
      // the gone comes on a later page, in an answer that has no crawl.
      let count = 0;
      const api: SyncApi = {
        ...server,
        pull: async (token, request) => {
          const answer = await server.pull(token, request);
          if (++count === 1) {
            expect(answer.crawls).toMatchObject([{ crawlId, status: 'ok' }]);
            expect(answer.person.more).toBe(true);
            server.memberRemoved(crawlId, me.personId);
          }
          return answer;
        },
      };
      await pull(api);
      expect(
        requests()
          .slice(-count)
          .filter(({ crawls }) => crawls.length > 0),
      ).toHaveLength(1);
      expect(await readCrawls()).toEqual([]);
      expect(await readCheckIns()).toEqual([]);
      expect(await readPlaces()).toEqual([]);
      expect(await readOutbox()).toEqual([]);
      expect(await readNotices()).toHaveLength(1);
    });

    it('removed and let back in between two pulls, both on one page: the crawl is there at its end, and what waited stays and is sent', async () => {
      const { crawlId, code } = await inCitasCrawl();
      const checkInId = await checkIn(db, { crawlId, place: typed('Pri Mari') });
      server.memberRemoved(crawlId, me.personId);
      const requestId = newId();
      await session.withToken((token) => server.askToJoin(token, { requestId, code }));
      server.answerRequest(requestId, 'let-in');
      await pull();
      expect(await readCrawls()).toMatchObject([{ id: crawlId, left_at: null, ended_at: null }]);
      expect(await readCheckIns()).toMatchObject([
        { id: checkInId, pending_action_id: expect.any(String) },
      ]);
      expect(await readOutbox()).toMatchObject([{ type: 'check-in', crawl_id: crawlId }]);
      await push();
      expect(await readOutbox()).toEqual([]);
      expect(server.checkInsOf(crawlId)).toMatchObject([{ id: checkInId }]);
    });

    it('a crawl whose removal and return are on two pages of a feed read on is dropped between them, with what waited', async () => {
      // Not a read from the start: each page is written as it comes, and at the first one she
      // is removed, for all the device knows.
      const { crawlId, code } = await inCitasCrawl();
      await checkIn(db, { crawlId, place: typed('Pri Mari') });
      server.memberRemoved(crawlId, me.personId);
      const requestId = newId();
      await session.withToken((token) => server.askToJoin(token, { requestId, code }));
      server.answerRequest(requestId, 'let-in');
      // The gone is the first change of what is left, alone on its page.
      server.setPageSize(1);
      await pull();
      expect(await readCrawls()).toMatchObject([{ id: crawlId, left_at: null, ended_at: null }]);
      expect((await memberNames()).sort()).toEqual(['Ana', 'Cita']);
      expect(await readCheckIns()).toEqual([]);
      expect(await readPlaces()).toEqual([]);
      expect(await readOutbox()).toEqual([]);
    });
  });

  describe("the person's feed read again from its start", () => {
    // Ana was removed from Cita's crawl and let back in, both pulled. Since then she has two
    // check-ins that wait, one of them sent once, and Cita has one the server has.
    async function backInWithUnsent() {
      const { crawlId, code } = await inCitasCrawl();
      server.memberRemoved(crawlId, me.personId);
      await pull();
      expect(await readCrawls()).toEqual([]);
      const requestId = newId();
      await session.withToken((token) => server.askToJoin(token, { requestId, code }));
      server.answerRequest(requestId, 'let-in');
      const union = place('Union');
      const citas = server.someoneChecksIn(crawlId, 'Cita', union);
      await pull();
      expect(await readCrawls()).toMatchObject([{ id: crawlId, left_at: null }]);

      const first = await checkIn(db, { crawlId, place: typed('Pri Mari') });
      const second = await checkIn(db, { crawlId, place: { placeId: union.id } });
      const [sentOnce] = await checkInEntries();
      await markSent(sentOnce!);
      return { crawlId, citas, mine: [first, second] };
    }

    const unsent = async () => ({
      checkIns: await db.all('SELECT * FROM check_ins WHERE pending_action_id IS NOT NULL'),
      places: await db.all('SELECT * FROM crawl_places WHERE pending_action_id IS NOT NULL'),
      outbox: await db.all('SELECT * FROM outbox ORDER BY seq'),
    });

    it.each<[string, string, number | null]>([
      ['every feed, as after an update', 'UPDATE feed_positions SET position = 0', null],
      ['every feed, over several pages', 'UPDATE feed_positions SET position = 0', 2],
      [
        "the person's feed alone",
        "UPDATE feed_positions SET position = 0 WHERE feed = 'person'",
        null,
      ],
      [
        "the person's feed alone, over several pages",
        "UPDATE feed_positions SET position = 0 WHERE feed = 'person'",
        2,
      ],
    ])(
      '%s: the old removal of a crawl she is back in does not drop what waits to be sent into it',
      async (_name, restart, pageSize) => {
        const { crawlId, citas, mine } = await backInWithUnsent();
        const before = await unsent();
        expect(before.checkIns).toHaveLength(2);
        expect(before.places).toHaveLength(1);
        expect(before.outbox).toHaveLength(2);
        const notices = await readNotices();

        await db.run(restart);
        if (pageSize !== null) server.setPageSize(pageSize);
        await pull();

        expect(await unsent()).toEqual(before);
        expect(await readCrawls()).toMatchObject([{ id: crawlId, left_at: null, ended_at: null }]);
        expect((await memberNames()).sort()).toEqual(['Ana', 'Cita']);
        expect((await readCheckIns()).map(({ id }) => id).sort()).toEqual([citas, ...mine].sort());
        expect(await readNotices()).toEqual(notices);

        // And they are sent, and taken.
        server.setPageSize(FEED_PAGE_SIZE);
        await push();
        await pull();
        expect(await readOutbox()).toEqual([]);
        expect(
          server
            .checkInsOf(crawlId)
            .map(({ id }) => id)
            .sort(),
        ).toEqual([citas, ...mine].sort());
        expect(await unsent()).toEqual({ checkIns: [], places: [], outbox: [] });
      },
    );

    it('a removal she was not let back in after still takes what waited, read again or not', async () => {
      const { crawlId } = await inCitasCrawl();
      server.memberRemoved(crawlId, me.personId);
      // The device has not heard of it, and she checks in.
      await checkIn(db, { crawlId, place: typed('Pri Mari') });
      await db.run('UPDATE feed_positions SET position = 0');
      server.setPageSize(2);
      await pull();
      expect(await readCrawls()).toEqual([]);
      expect(await readCheckIns()).toEqual([]);
      expect(await readPlaces()).toEqual([]);
      expect(await readOutbox()).toEqual([]);
      expect(await readNotices()).toHaveLength(1);
    });
  });

  describe('a crawl that is over keeps them', () => {
    it('an ended crawl keeps its places and check-ins, and one that still waits stays to be sent', async () => {
      const crawlId = await pushCrawl();
      const mari = place('Pri Mari');
      const beas = server.someoneChecksIn(crawlId, 'Bea', mari);
      const sent = await checkIn(db, { crawlId, place: typed('Daktari') });
      await push();
      await pull();
      const waits = await checkIn(db, { crawlId, place: { placeId: mari.id } });
      const [actionId] = await checkInEntries();

      server.crawlEnds(crawlId);
      await live();

      expect(await readCrawls()).toMatchObject([{ id: crawlId, ended_at: PINNED_TIME }]);
      expect(await readCheckIns()).toMatchObject([
        { id: beas, pending_action_id: null },
        { id: sent, pending_action_id: null },
        { id: waits, pending_action_id: actionId },
      ]);
      expect((await readPlaces()).map(({ name }) => name)).toEqual(['Pri Mari', 'Daktari']);
      expect(await readOutbox()).toMatchObject([{ id: actionId, crawl_id: crawlId }]);

      // Made before the end: the server takes it, and its record comes.
      await push();
      await pull();
      expect(await readOutbox()).toEqual([]);
      expect(
        (await readCheckIns()).map(({ id, pending_action_id }) => [id, pending_action_id]),
      ).toEqual([
        [beas, null],
        [sent, null],
        [waits, null],
      ]);
      // Read again in full, an ended crawl is as it was.
      await pull();
      expect(await readCheckIns()).toHaveLength(3);
      expect(await readPlaces()).toHaveLength(2);
    });

    it('someone who left keeps theirs, sent and waiting, and the end brings the rest', async () => {
      const { crawlId } = await inCitasCrawl();
      const union = place('Union');
      const citas = server.someoneChecksIn(crawlId, 'Cita', union);
      const sent = await checkIn(db, { crawlId, place: typed('Pri Mari') });
      await push();
      await pull();
      const waits = await checkIn(db, { crawlId, place: { placeId: union.id } });
      const [actionId] = await checkInEntries();

      server.memberLeaves(crawlId, me.personId);
      await pull();
      expect(await db.all('SELECT left_at, ended_at FROM crawls')).toEqual([
        { left_at: PINNED_TIME, ended_at: null },
      ]);
      expect(await readCheckIns()).toMatchObject([
        { id: citas, pending_action_id: null },
        { id: sent, pending_action_id: null },
        { id: waits, pending_action_id: actionId },
      ]);
      expect(await readPlaces()).toHaveLength(2);
      expect(await readOutbox()).toMatchObject([{ id: actionId, crawl_id: crawlId }]);

      // The feeds again from their start: still so.
      await db.run('UPDATE feed_positions SET position = 0');
      await pull();
      expect((await readCheckIns()).map(({ id }) => id).sort()).toEqual(
        [citas, sent, waits].sort(),
      );
      expect(await readOutbox()).toHaveLength(1);

      // What she did before she left is taken, and shows as sent though no record comes for it
      // while the crawl is on.
      await push();
      await pull();
      expect(await readOutbox()).toEqual([]);
      expect(await db.all('SELECT id FROM check_ins WHERE pending_action_id IS NOT NULL')).toEqual(
        [],
      );
      expect(await readCheckIns()).toHaveLength(3);

      // Cita goes on without her; she gets it when the crawl has ended.
      const later1 = server.someoneChecksIn(crawlId, 'Cita', place('Daktari'));
      await pull();
      expect(await readCheckIns()).toHaveLength(3);
      server.crawlEnds(crawlId);
      await pull();
      expect((await readCheckIns()).map(({ id }) => id).sort()).toEqual(
        [citas, sent, waits, later1].sort(),
      );
      expect(await readPlaces()).toHaveLength(3);
    });
  });

  describe('a device the server forgot', () => {
    it('a crawl the server never showed goes with its check-ins, their places and their entries', async () => {
      // The start was accepted and never pulled: the crawl goes with the old person.
      const crawlId = await pushCrawl();
      await checkIn(db, { crawlId, place: typed('Pri Mari') });
      await checkIn(db, { crawlId, place: typed('Daktari') });
      const [sentOnce] = await checkInEntries();
      await markSent(sentOnce!);
      expect(await readOutbox()).toMatchObject([
        { type: 'check-in', crawl_id: crawlId },
        { type: 'check-in', crawl_id: crawlId },
      ]);

      await db.transaction((tx) => forgottenByServer(tx));

      expect(await readCrawls()).toEqual([]);
      expect(await readMembers()).toEqual([]);
      expect(await readCheckIns()).toEqual([]);
      expect(await readPlaces()).toEqual([]);
      // Only the name, which is sent again to the new person.
      expect(await readOutbox()).toMatchObject([{ type: 'set-name', crawl_id: null }]);
    });

    it('a crawl the server has keeps its waiting check-in, and so does a crawl whose start still waits', async () => {
      const first = await pushCrawl();
      const beas = server.someoneChecksIn(first, 'Bea', place('Union'));
      await pull();
      const inFirst = await checkIn(db, { crawlId: first, place: typed('Pri Mari') });
      server.crawlEnds(first);
      await pull();
      // A new crawl, not sent yet, with a check-in.
      const second = await startCrawl(db);
      const inSecond = await checkIn(db, { crawlId: second, place: typed('Daktari') });
      const before = {
        checkIns: await readCheckIns(),
        places: await readPlaces(),
        checkInEntries: await checkInEntries(),
      };
      expect(before.checkIns.map(({ id }) => id)).toEqual([beas, inFirst, inSecond]);
      expect(before.checkInEntries).toHaveLength(2);

      await db.transaction((tx) => forgottenByServer(tx));

      expect(await readCheckIns()).toEqual(before.checkIns);
      expect(await readPlaces()).toEqual(before.places);
      expect(await checkInEntries()).toEqual(before.checkInEntries);
      expect((await readCrawls()).map(({ id }) => id).sort()).toEqual([first, second].sort());
      expect((await readOutbox()).map(({ type }) => type)).toEqual([
        'check-in',
        'start-crawl',
        'check-in',
        'set-name',
      ]);
    });

    it('for real: the new person is in none of the old crawls, and what waited for them goes with them', async () => {
      const crawlId = await pushCrawl();
      await pull();
      await checkIn(db, { crawlId, place: typed('Pri Mari') });
      server.forgetDevice(me.deviceId);

      // The push registers the device again; the check-in is refused, and the row stays to say so.
      await push();
      expect(await readOutbox()).toMatchObject([
        { type: 'check-in', crawl_id: crawlId, status: 'refused' },
      ]);
      expect(await readCheckIns()).toHaveLength(1);
      // The pull then finds the crawl gone, and takes all of it.
      await pull();
      expect(await readCrawls()).toEqual([]);
      expect(await readCheckIns()).toEqual([]);
      expect(await readPlaces()).toEqual([]);
      expect(await readOutbox()).toEqual([]);
    });
  });
});
