import {
  ACCESS_TOKEN_TTL_SECONDS,
  type ActionEnvelope,
  CHALLENGE_TTL_SECONDS,
  CHECK_INS_MAX_PER_CRAWL,
  FEED_PAGE_SIZE,
  type MemberRecord,
  PULL_MAX_CRAWLS,
  PUSH_MAX_ACTIONS,
  type ReceivedCrawlFeedResult,
  REFUSALS,
  type RefusalCode,
  registrationMessage,
  tokenMessage,
  VENUE_CHANGE_RECORDS_MAX_PER_CRAWL,
} from '@izi-crawler/shared';

import { now, nowIso, resetClock, setClock } from '../../clock';
import { toBase64Url } from '../../identity/base64url';
import { newId } from '../../ids';
import { generateKeyPair, sign } from '../../signing';
import { ApiResponseError, ApiUnreachableError } from '../api';
import { createFakeServer, type FakeServer } from './fake-server';

jest.mock('expo-crypto', () => jest.requireActual('../../testing/expo-crypto-node'));

type Device = { deviceId: string; personId: string; publicKey: string; privateKey: Uint8Array };
type SignedIn = Device & { token: string };

const START = Date.parse('2026-12-31T18:00:00.000Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

let server: FakeServer;

const at = (ms: number) => new Date(START + ms).toISOString();
const moveClock = (ms: number) => {
  const moved = now().getTime() + ms;
  setClock(() => new Date(moved));
};

beforeEach(() => {
  setClock(() => new Date(START));
  server = createFakeServer();
});

afterEach(() => {
  resetClock();
  jest.useRealTimers();
});

const signed = async (message: string, privateKey: Uint8Array) =>
  toBase64Url(await sign(new TextEncoder().encode(message), privateKey));

async function newDevice(): Promise<Device> {
  const { publicKey, privateKey } = await generateKeyPair();
  return { deviceId: newId(), personId: newId(), publicKey: toBase64Url(publicKey), privateKey };
}

async function registration(device: Device) {
  const { deviceId, personId, publicKey, privateKey } = device;
  const signature = await signed(registrationMessage(device), privateKey);
  return { deviceId, personId, publicKey, signature };
}

const register = async (device: Device) => server.registerDevice(await registration(device));

async function tokenRequest(device: Device) {
  const { challengeId, nonce } = await server.challenge({ deviceId: device.deviceId });
  const signature = await signed(tokenMessage({ challengeId, nonce }), device.privateKey);
  return { challengeId, signature };
}

const signIn = async (device: Device) =>
  (await server.token(await tokenRequest(device))).accessToken;

async function signedIn(): Promise<SignedIn> {
  const device = await newDevice();
  await register(device);
  return { ...device, token: await signIn(device) };
}

const setName = (name: unknown, extra: object = {}): ActionEnvelope => ({
  id: newId(),
  type: 'set-name',
  happenedAt: nowIso(),
  name,
  ...extra,
});

const startCrawl = (crawlId = newId(), extra: object = {}): ActionEnvelope => ({
  id: newId(),
  type: 'start-crawl',
  happenedAt: nowIso(),
  crawlId,
  ...extra,
});

const push = async (device: SignedIn, actions: ActionEnvelope[]) =>
  (await server.push(device.token, { sentAt: nowIso(), actions })).results;

const pull = (device: SignedIn, after = 0, ...crawls: { crawlId: string; after: number }[]) =>
  server.pull(device.token, { person: { after }, crawls });

async function crawlFeed(device: SignedIn, crawlId: string, after = 0) {
  const result: ReceivedCrawlFeedResult = (await pull(device, 0, { crawlId, after })).crawls[0]!;
  if (result.status !== 'ok') throw new Error('Expected an ok crawl');
  return result;
}

async function withCrawl(name = 'Ana'): Promise<SignedIn & { crawlId: string }> {
  const device = await signedIn();
  const crawlId = newId();
  const results = await push(device, [setName(name), startCrawl(crawlId)]);
  expect(results.map((r) => r.status)).toEqual(['accepted', 'accepted']);
  return { ...device, crawlId };
}

const accepted = ({ id }: ActionEnvelope) => ({ id, status: 'accepted' });
const refused = ({ id }: ActionEnvelope, code: RefusalCode) => ({
  id,
  status: 'refused',
  code,
  reason: REFUSALS[code],
});

const memberOf = (crawlId: string, personId: string, name: string): MemberRecord => ({
  crawlId,
  personId,
  name,
  isAdmin: false,
  joinedAt: nowIso(),
});

async function expectError(promise: Promise<unknown>, status: number, code: string) {
  const error = await promise.then(
    () => 'no error',
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ApiResponseError);
  expect(error).toMatchObject({ status, code });
}

describe('registering', () => {
  it('makes the person and the first change of their feed', async () => {
    const device = await newDevice();
    const { deviceId, personId } = device;
    expect(await register(device)).toEqual({ deviceId, personId });
    expect([...server.persons]).toEqual([[personId, { name: null }]]);

    const answer = await pull({ ...device, token: await signIn(device) });
    expect(answer).toEqual({
      person: {
        changes: [{ seq: 1, kind: 'profile', id: personId, record: { personId, name: null } }],
        position: 1,
        more: false,
      },
      crawls: [],
    });
  });

  it('the same request again changes nothing', async () => {
    const device = await withCrawl();
    const { deviceId, personId } = device;
    expect(await register(device)).toEqual({ deviceId, personId });
    expect((await pull(device)).person.position).toBe(3);
  });

  it('refuses a signature by another key or over another person', async () => {
    const device = await newDevice();
    const other = await newDevice();
    const request = await registration(device);
    const byOther = await signed(registrationMessage(device), other.privateKey);

    const wrongKey = server.registerDevice({ ...request, signature: byOther });
    await expectError(wrongKey, 401, 'signature_invalid');
    const wrongPerson = server.registerDevice({ ...request, personId: other.personId });
    await expectError(wrongPerson, 401, 'signature_invalid');
    expect(server.persons.size).toBe(0);
  });

  it('refuses an ID or a key that is taken', async () => {
    const known = await newDevice();
    await register(known);
    const other = await newDevice();

    const { deviceId, personId, publicKey, privateKey } = known;
    await expectError(register({ ...other, deviceId }), 409, 'device_exists');
    await expectError(register({ ...known, personId: other.personId }), 409, 'device_exists');
    await expectError(register({ ...other, publicKey, privateKey }), 409, 'device_exists');
    await expectError(register({ ...other, personId }), 409, 'person_exists');
  });

  it('refuses a body that does not fit the schema', async () => {
    const request = await registration(await newDevice());
    const call = server.registerDevice({ ...request, deviceId: 'device' });
    await expectError(call, 400, 'invalid_request');
  });
});

describe('signing in', () => {
  it('gives a challenge and a token with their lifetimes', async () => {
    const device = await newDevice();
    await register(device);
    const challenge = await server.challenge({ deviceId: device.deviceId });
    expect(challenge.expiresInSeconds).toBe(CHALLENGE_TTL_SECONDS);
    const token = await server.token(await tokenRequest(device));
    expect(token.expiresInSeconds).toBe(ACCESS_TOKEN_TTL_SECONDS);
  });

  it('has no challenge for an unknown device', async () => {
    await expectError(server.challenge({ deviceId: newId() }), 404, 'device_unknown');
  });

  it('takes a challenge once, also when asked twice at the same moment', async () => {
    const device = await newDevice();
    await register(device);
    const request = await tokenRequest(device);

    const answers = await Promise.allSettled([server.token(request), server.token(request)]);
    expect(answers.map((a) => a.status).sort()).toEqual(['fulfilled', 'rejected']);
    await expectError(server.token(request), 401, 'challenge_failed');
  });

  it('refuses a wrong signature, and the challenge is used', async () => {
    const device = await newDevice();
    await register(device);
    const request = await tokenRequest(device);
    const signature = await signed('something else', device.privateKey);

    await expectError(server.token({ ...request, signature }), 401, 'challenge_failed');
    await expectError(server.token(request), 401, 'challenge_failed');
  });

  it('ends a challenge after its lifetime', async () => {
    const device = await newDevice();
    await register(device);
    const inTime = await tokenRequest(device);
    const late = await tokenRequest(device);

    moveClock(CHALLENGE_TTL_SECONDS * 1000 - 1);
    await expect(server.token(inTime)).resolves.toBeDefined();
    moveClock(1);
    await expectError(server.token(late), 401, 'challenge_failed');
  });
});

describe('the access token', () => {
  it('ends after its lifetime', async () => {
    const device = await signedIn();
    moveClock(ACCESS_TOKEN_TTL_SECONDS * 1000 - 1);
    await expect(pull(device)).resolves.toBeDefined();
    moveClock(1);
    await expectError(pull(device), 401, 'token_expired');
    await expectError(push(device, []), 401, 'token_expired');
  });

  it('is needed, and must be one the server gave', async () => {
    const device = await signedIn();
    await expectError(pull({ ...device, token: '' }), 401, 'token_missing');
    await expectError(pull({ ...device, token: 'other' }), 401, 'token_invalid');
  });

  it('is checked before the body', async () => {
    const device = { ...(await signedIn()), token: 'other' };
    const tooMany = Array.from({ length: PUSH_MAX_ACTIONS + 1 }, () => setName('Ana'));
    await expectError(push(device, tooMany), 401, 'token_invalid');
  });
});

describe('pushing', () => {
  it('sets a name, trimmed, with a change in the feed of the person and of the crawl', async () => {
    const device = await withCrawl('Ana');
    const { personId, crawlId } = device;
    const action = setName('  Bea ');
    expect(await push(device, [action])).toEqual([accepted(action)]);

    expect(server.persons.get(personId)).toEqual({ name: 'Bea' });
    expect((await pull(device, 3)).person.changes).toEqual([
      { seq: 4, kind: 'profile', id: personId, record: { personId, name: 'Bea' } },
    ]);
    expect((await crawlFeed(device, crawlId, 3)).changes).toEqual([
      {
        seq: 4,
        kind: 'member',
        id: personId,
        record: { crawlId, personId, name: 'Bea', isAdmin: true, joinedAt: at(0) },
      },
    ]);
  });

  it('a new name does not reach an ended crawl, which keeps the names it ended with', async () => {
    const device = await withCrawl();
    server.crawlEnds(device.crawlId);
    const next = startCrawl();
    await push(device, [next, setName('Bea')]);
    const { changes } = await crawlFeed(device, device.crawlId);
    const kinds = ['crawl', 'member', 'crawl-details', 'crawl', 'crawl-details'];
    expect(changes).toMatchObject(kinds.map((kind) => ({ kind })));
    // The crawl that is on gets it.
    const on = await crawlFeed(device, (next as unknown as { crawlId: string }).crawlId, 3);
    expect(on.changes).toMatchObject([{ seq: 4, kind: 'member', record: { name: 'Bea' } }]);
  });

  it('starts a crawl, with its changes in both feeds', async () => {
    const device = await signedIn();
    const { personId } = device;
    const crawlId = newId();
    await push(device, [setName('Ana'), startCrawl(crawlId)]);

    const record = { id: crawlId, name: null, startedAt: at(0), endedAt: null };
    expect([...server.crawls]).toEqual([[crawlId, record]]);
    const { inviteCode } = server.details.get(crawlId)!;
    const answer = await pull(device, 2, { crawlId, after: 0 });
    expect(answer.person.changes).toEqual([
      { seq: 3, kind: 'crawl', id: crawlId, record: { ...record, leftAt: null } },
    ]);
    expect(answer.crawls).toEqual([
      {
        crawlId,
        status: 'ok',
        changes: [
          { seq: 1, kind: 'crawl', id: crawlId, record },
          {
            seq: 2,
            kind: 'member',
            id: personId,
            record: { crawlId, personId, name: 'Ana', isAdmin: true, joinedAt: at(0) },
          },
          {
            seq: 3,
            kind: 'crawl-details',
            id: crawlId,
            record: { crawlId, inviteCode, letsIn: 'admins', startedByName: 'Ana' },
          },
        ],
        position: 3,
        more: false,
      },
    ]);
  });

  it('gives each crawl that is on a code of its own, of 6 characters that do not read alike', async () => {
    const codes = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const { crawlId } = await withCrawl();
      const { inviteCode } = server.details.get(crawlId)!;
      expect(inviteCode).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
      codes.add(inviteCode!);
    }
    expect(codes.size).toBe(20);
  });

  it('repeats the stored answer and does nothing twice', async () => {
    const device = await signedIn();
    const crawlId = newId();
    const name = setName('Ana');
    const first = startCrawl(crawlId);
    const second = startCrawl();
    const answers = [accepted(name), accepted(first), refused(second, 'already_in_crawl')];
    expect(await push(device, [name, first, second])).toEqual(answers);

    // The second start would be accepted now, were its answer not stored.
    server.crawlEnds(crawlId);
    expect(await push(device, [name, first, second, name])).toEqual([...answers, accepted(name)]);
    expect((await pull(device)).person.position).toBe(4);
    expect(server.crawls.size).toBe(1);
  });

  it('refuses an action ID that another person used, and stores nothing', async () => {
    const ana = await signedIn();
    const bea = await signedIn();
    const action = setName('Ana');
    await push(ana, [action]);
    expect(await push(bea, [action])).toEqual([refused(action, 'invalid_action')]);
    expect(server.persons.get(bea.personId)).toEqual({ name: null });
    expect(await push(ana, [action])).toEqual([accepted(action)]);
  });

  it('takes a new start after the crawl ended', async () => {
    const device = await withCrawl();
    server.crawlEnds(device.crawlId);
    const next = startCrawl();
    expect(await push(device, [next])).toEqual([accepted(next)]);
  });

  it('refuses a start with a crawl ID that exists', async () => {
    const { crawlId } = await withCrawl();
    const action = startCrawl(crawlId);
    expect(await push(await signedIn(), [action])).toEqual([refused(action, 'invalid_action')]);
  });

  it('refuses what depends on a refused, unknown or foreign action', async () => {
    const device = await withCrawl();
    const foreign = setName('Bea');
    await push(await signedIn(), [foreign]);

    const start = startCrawl();
    const onRefused = setName('A', { dependsOn: [start.id] });
    const onUnknown = setName('B', { dependsOn: [newId()] });
    const onForeign = setName('C', { dependsOn: [foreign.id] });
    expect(await push(device, [start, onRefused, onUnknown, onForeign])).toEqual([
      refused(start, 'already_in_crawl'),
      refused(onRefused, 'depends_on_refused'),
      refused(onUnknown, 'depends_on_refused'),
      refused(onForeign, 'depends_on_refused'),
    ]);
    expect(server.persons.get(device.personId)).toEqual({ name: 'Ana' });
  });

  it('takes what depends on an accepted action, named twice or in an earlier batch', async () => {
    const device = await signedIn();
    const first = setName('Ana');
    const second = setName('Bea', { dependsOn: [first.id, first.id] });
    expect(await push(device, [first, second])).toEqual([accepted(first), accepted(second)]);
    const third = setName('Cene', { dependsOn: [second.id] });
    expect(await push(device, [third])).toEqual([accepted(third)]);
  });

  it.each<[string, unknown, RefusalCode]>([
    ['empty after trimming', '  ', 'name_length'],
    ['of 41 characters', 'x'.repeat(41), 'name_length'],
    ['that is a number', 42, 'invalid_action'],
    ['with a NUL', `Ana${String.fromCharCode(0)}`, 'invalid_action'],
    ['with a lone surrogate', `Ana${String.fromCharCode(0xd83d)}`, 'invalid_action'],
  ])('refuses a name %s and handles the others', async (_name, name, code) => {
    const device = await signedIn();
    const bad = setName(name);
    const good = setName('Ana');
    expect(await push(device, [bad, good])).toEqual([refused(bad, code), accepted(good)]);
    expect((await pull(device)).person.position).toBe(2);
  });

  it('refuses an unknown type and a start without a crawl ID', async () => {
    const unknown = { id: newId(), type: 'fly', happenedAt: nowIso() };
    const noCrawl = { id: newId(), type: 'start-crawl', happenedAt: nowIso() };
    expect(await push(await signedIn(), [unknown, noCrawl])).toEqual([
      refused(unknown, 'invalid_action'),
      refused(noCrawl, 'invalid_action'),
    ]);
  });

  it('answers 400 to too many actions or one with no ID, and applies nothing', async () => {
    const device = await signedIn();
    const actions = Array.from({ length: PUSH_MAX_ACTIONS + 1 }, () => setName('Ana'));
    await expectError(push(device, actions), 400, 'invalid_request');
    const noId = { type: 'set-name', name: 'Ana' } as unknown as ActionEnvelope;
    await expectError(push(device, [setName('Ana'), noId]), 400, 'invalid_request');
    expect(server.persons.get(device.personId)).toEqual({ name: null });

    expect(await push(device, actions.slice(1))).toHaveLength(PUSH_MAX_ACTIONS);
  });

  it('keeps the newer name when an older one comes later; on a tie the later one wins', async () => {
    const device = await signedIn();
    const newer = setName('Newer');
    const older = setName('Older', { happenedAt: at(-HOUR) });
    expect(await push(device, [newer, older])).toEqual([accepted(newer), accepted(older)]);
    expect(server.persons.get(device.personId)).toEqual({ name: 'Newer' });
    expect((await pull(device)).person.position).toBe(2);

    await push(device, [setName('Tie')]);
    expect(server.persons.get(device.personId)).toEqual({ name: 'Tie' });
  });
});

describe("the server's clock", () => {
  const startedAt = async (offset: number, happenedAt: string) => {
    server.setServerClockOffset(offset);
    const crawlId = newId();
    await push(await signedIn(), [startCrawl(crawlId, { happenedAt })]);
    return server.crawls.get(crawlId)!.startedAt;
  };

  it('moves the times of a device that is off by more than the tolerance', async () => {
    expect(await startedAt(-2 * HOUR, at(-10 * MINUTE))).toBe(at(-2 * HOUR - 10 * MINUTE));
    expect(await startedAt(24 * HOUR, at(-5 * MINUTE))).toBe(at(24 * HOUR - 5 * MINUTE));
  });

  it('leaves the times of a device within the tolerance', async () => {
    expect(await startedAt(30_000, at(-MINUTE))).toBe(at(-MINUTE));
    expect(await startedAt(-30_000, at(-MINUTE))).toBe(at(-MINUTE));
    expect(await startedAt(30_001, at(-MINUTE))).toBe(at(30_001 - MINUTE));
  });

  it("never gives a time after the server's now", async () => {
    expect(await startedAt(0, at(MINUTE))).toBe(at(0));
    expect(await startedAt(-10_000, at(0))).toBe(at(-10_000));
  });

  it('gives the time a crawl ended', async () => {
    const { crawlId } = await withCrawl();
    server.setServerClockOffset(HOUR);
    server.crawlEnds(crawlId);
    expect(server.crawls.get(crawlId)!.endedAt).toBe(at(HOUR));
  });
});

describe('pulling', () => {
  it('gives only what came after a position, and keeps the position when nothing did', async () => {
    const device = await withCrawl();
    const { crawlId } = device;
    const answer = await pull(device, 2, { crawlId, after: 2 });
    expect(answer.person.changes.map((c) => c.seq)).toEqual([3]);
    expect(answer.crawls).toMatchObject([{ changes: [{ seq: 3 }], position: 3 }]);

    expect(await pull(device, 3, { crawlId, after: 3 })).toEqual({
      person: { changes: [], position: 3, more: false },
      crawls: [{ crawlId, status: 'ok', changes: [], position: 3, more: false }],
    });
  });

  it('reads a position past the end as 0', async () => {
    const device = await withCrawl();
    const answer = await pull(device, 4, { crawlId: device.crawlId, after: 4 });
    expect(answer.person.changes.map((c) => c.seq)).toEqual([1, 2, 3]);
    expect(answer.crawls).toMatchObject([
      { changes: [{ seq: 1 }, { seq: 2 }, { seq: 3 }], position: 3 },
    ]);
  });

  it("answers in the request's order, unavailable for a foreign or an unknown crawl", async () => {
    const ana = await withCrawl('Ana');
    const bea = await withCrawl('Bea');
    const unknown = newId();
    const asked = [bea.crawlId, ana.crawlId, unknown, ana.crawlId];
    const answer = await pull(ana, 0, ...asked.map((crawlId) => ({ crawlId, after: 0 })));

    expect(answer.crawls.map((c) => c.crawlId)).toEqual(asked);
    expect(answer.crawls[0]).toEqual({ crawlId: bea.crawlId, status: 'unavailable' });
    expect(answer.crawls[2]).toEqual({ crawlId: unknown, status: 'unavailable' });
    expect(answer.crawls[1]).toMatchObject({ status: 'ok', position: 3 });
    expect(answer.crawls[3]).toEqual(answer.crawls[1]);
    expect(JSON.stringify(answer)).not.toContain(bea.personId);
  });

  it('comes in pages', async () => {
    const device = await withCrawl();
    const { crawlId } = device;
    await push(device, [setName('Bea')]);
    server.setPageSize(2);

    const first = await pull(device, 0, { crawlId, after: 0 });
    expect(first.person).toMatchObject({ changes: [{ seq: 1 }, { seq: 2 }], more: true });
    expect(first.person.position).toBe(2);
    expect(first.crawls).toMatchObject([{ position: 2, more: true }]);

    // A last page that is exactly full has no more after it.
    const second = await pull(device, 2, { crawlId, after: 2 });
    expect(second.person).toMatchObject({ changes: [{ seq: 3 }, { seq: 4 }], more: false });
    expect(second.crawls).toMatchObject([{ position: 4, more: false }]);
  });

  it("has the real server's page size", async () => {
    const device = await withCrawl();
    const { crawlId, personId } = device;
    for (let i = 3; i < FEED_PAGE_SIZE + 1; i++) {
      server.deliver(crawlId, memberOf(crawlId, personId, `Ana ${i}`));
    }
    const page = await crawlFeed(device, crawlId);
    expect(page.changes).toHaveLength(FEED_PAGE_SIZE);
    expect(page).toMatchObject({ position: FEED_PAGE_SIZE, more: true });
  });

  it('answers 400 to too many crawls', async () => {
    const crawls = Array.from({ length: PULL_MAX_CRAWLS + 1 }, () => ({
      crawlId: newId(),
      after: 0,
    }));
    await expectError(pull(await signedIn(), 0, ...crawls), 400, 'invalid_request');
  });
});

describe('crawl settings', () => {
  const change = (device: SignedIn & { crawlId: string }, body: object) =>
    server.changeCrawlSettings(device.token, device.crawlId, body);

  it("a new name is a crawl record in the crawl's feed only, and null takes it away", async () => {
    const ana = await withCrawl();
    const { crawlId } = ana;
    await expect(change(ana, { name: '  Stag night ' })).resolves.toEqual({});
    const record = { id: crawlId, name: 'Stag night', startedAt: at(0), endedAt: null };
    expect(server.crawls.get(crawlId)).toEqual(record);
    expect((await crawlFeed(ana, crawlId, 3)).changes).toEqual([
      { seq: 4, kind: 'crawl', id: crawlId, record },
    ]);
    expect((await pull(ana, 3)).person.changes).toEqual([]);

    await change(ana, { name: null });
    expect(server.crawls.get(crawlId)!.name).toBeNull();
    expect((await crawlFeed(ana, crawlId, 4)).changes).toMatchObject([
      { seq: 5, kind: 'crawl', record: { name: null } },
    ]);
  });

  it('who lets people in is written as the details again, with the code as it was', async () => {
    const ana = await withCrawl();
    const { crawlId } = ana;
    const { inviteCode } = server.details.get(crawlId)!;
    await change(ana, { letsIn: 'members' });
    expect((await crawlFeed(ana, crawlId, 3)).changes).toEqual([
      {
        seq: 4,
        kind: 'crawl-details',
        id: crawlId,
        record: { crawlId, inviteCode, letsIn: 'members', startedByName: 'Ana' },
      },
    ]);
  });

  it('what is left out, or is as it was, writes nothing', async () => {
    const ana = await withCrawl();
    await change(ana, {});
    await change(ana, { name: null, letsIn: 'admins' });
    expect((await crawlFeed(ana, ana.crawlId, 3)).changes).toEqual([]);
  });

  it('is for an admin of a crawl that is on, and the checks come in that order', async () => {
    const ana = await withCrawl();
    const bea = await signedIn();
    const { crawlId } = ana;
    const asBea = (body: object) => server.changeCrawlSettings(bea.token, crawlId, body);
    await expectError(asBea({ name: 'Mine' }), 404, 'crawl_not_found');
    await expectError(
      server.changeCrawlSettings(ana.token, newId(), { name: 'x' }),
      404,
      'crawl_not_found',
    );
    await expectError(server.changeCrawlSettings('nope', crawlId, {}), 401, 'token_invalid');
    server.deliver(crawlId, memberOf(crawlId, bea.personId, 'Bea'));
    await expectError(asBea({ name: 'Mine' }), 403, 'not_admin');
    server.crawlEnds(crawlId);
    await expectError(asBea({ name: 'Mine' }), 403, 'not_admin');
    await expectError(change(ana, { name: 'Late' }), 409, 'crawl_ended');
    expect(server.crawls.get(crawlId)!.name).toBeNull();
  });

  it('answers 400 to a body that does not fit: a bad name, an unknown value or key', async () => {
    const ana = await withCrawl();
    for (const bad of [{ name: '' }, { name: 'x'.repeat(41) }, { letsIn: 'all' }, { extra: 1 }]) {
      await expectError(change(ana, bad), 400, 'invalid_request');
    }
    // The token is checked before the body.
    await expectError(
      server.changeCrawlSettings('nope', ana.crawlId, { name: '' }),
      401,
      'token_invalid',
    );
  });

  it('can lose its answer after the change was made', async () => {
    const ana = await withCrawl();
    server.failNext('changeCrawlSettings', new ApiUnreachableError('lost'), {
      afterApplying: true,
    });
    await expect(change(ana, { name: 'Stag night' })).rejects.toBeInstanceOf(ApiUnreachableError);
    expect(server.crawls.get(ana.crawlId)!.name).toBe('Stag night');
  });

  it('settingsChange changes it as another admin would, and throws for a crawl it does not know', async () => {
    const ana = await withCrawl();
    server.settingsChange(ana.crawlId, { name: 'Stag night', letsIn: 'members' });
    expect((await crawlFeed(ana, ana.crawlId, 3)).changes).toMatchObject([
      { seq: 4, kind: 'crawl', record: { name: 'Stag night' } },
      { seq: 5, kind: 'crawl-details', record: { letsIn: 'members' } },
    ]);
    const unknown = newId();
    expect(() => server.settingsChange(unknown, { name: 'x' })).toThrow(unknown);
  });
});

describe('invites and requests to join', () => {
  // Ana's crawl, and Bor: signed in, with a name, in no crawl.
  async function anaAndBor() {
    const ana = await withCrawl();
    const bor = await signedIn();
    await push(bor, [setName('Bor')]);
    const code = server.details.get(ana.crawlId)!.inviteCode!;
    return { ana, bor, code, crawlId: ana.crawlId };
  }
  const ask = (device: SignedIn, code: string, requestId = newId()) =>
    server.askToJoin(device.token, { requestId, code });
  const myChanges = async (device: SignedIn, after: number) =>
    (await pull(device, after)).person.changes;
  const WRONG = 'ZZZZZZ';

  it('a look-up gives the name, the start, who started it and the member count', async () => {
    const { bor, code } = await anaAndBor();
    await expect(server.lookUpInvite(bor.token, { code })).resolves.toEqual({
      crawl: { name: null, startedAt: at(0), startedByName: 'Ana', memberCount: 1 },
    });
    await expectError(server.lookUpInvite(bor.token, { code: WRONG }), 404, 'invite_not_found');
    await expectError(server.lookUpInvite(bor.token, { code: 'k7p2qx' }), 400, 'invalid_request');
    await expectError(server.lookUpInvite('nope', { code }), 401, 'token_invalid');
  });

  it('the code of an ended crawl finds nothing', async () => {
    const { ana, bor, code } = await anaAndBor();
    await server.endCrawl(ana.token, ana.crawlId);
    await expectError(server.lookUpInvite(bor.token, { code }), 404, 'invite_not_found');
    await expectError(ask(bor, code), 404, 'invite_not_found');
  });

  it('ten wrong codes in ten minutes, then every try is refused until the window has passed', async () => {
    const { bor, code } = await anaAndBor();
    for (let i = 0; i < 9; i++) {
      await expectError(server.lookUpInvite(bor.token, { code: WRONG }), 404, 'invite_not_found');
    }
    // A right code is not counted, and asking shares the count.
    await server.lookUpInvite(bor.token, { code });
    await expectError(ask(bor, WRONG), 404, 'invite_not_found');
    await expectError(server.lookUpInvite(bor.token, { code }), 429, 'too_many_tries');
    await expectError(ask(bor, code), 429, 'too_many_tries');
    moveClock(10 * MINUTE);
    bor.token = await signIn(bor);
    await expect(server.lookUpInvite(bor.token, { code })).resolves.toBeDefined();
  });

  it("asking writes the request into the crawl's feed and the person's own", async () => {
    const { ana, bor, code, crawlId } = await anaAndBor();
    const requestId = newId();
    const record = {
      id: requestId,
      crawlId,
      code,
      crawlName: null,
      crawlStartedAt: at(0),
      startedByName: 'Ana',
      memberCount: 1,
      answeredBy: 'admins',
      status: 'waiting',
      askedAt: at(0),
    };
    await expect(ask(bor, code, requestId)).resolves.toEqual({ request: record });
    expect(await myChanges(bor, 2)).toEqual([
      { seq: 3, kind: 'join-request', id: requestId, record },
    ]);
    expect((await crawlFeed(ana, crawlId, 3)).changes).toEqual([
      {
        seq: 4,
        kind: 'join-request',
        id: requestId,
        record: { id: requestId, crawlId, name: 'Bor', askedAt: at(0), removedEarlier: false },
      },
    ]);
    // Nothing of the crawl's feed for someone who waits.
    expect((await pull(bor, 0, { crawlId, after: 0 })).crawls).toEqual([
      { crawlId, status: 'unavailable' },
    ]);
    // The same ask again, and a second ask in the same crawl, are the request as it stands.
    await expect(ask(bor, code, requestId)).resolves.toEqual({ request: record });
    await expect(ask(bor, code)).resolves.toEqual({ request: record });
    expect(server.requests.size).toBe(1);
  });

  it('refuses an ask with no name, from a crawl, with a request open elsewhere, and a full crawl', async () => {
    const { ana, bor, code } = await anaAndBor();
    const nameless = await signedIn();
    await expectError(ask(nameless, code), 409, 'name_required');
    await expectError(ask(ana, code), 409, 'already_in_crawl');
    const other = server.crawlOf('Cita');
    await ask(bor, other.code);
    await expectError(ask(bor, code), 409, 'request_open');
    // Another person's request ID.
    const [taken] = [...server.requests.keys()];
    const dan = await signedIn();
    await push(dan, [setName('Dan')]);
    await expectError(ask(dan, code, taken), 400, 'invalid_request');
    for (let i = 0; i < 20; i++) {
      const one = await signedIn();
      await push(one, [setName(`P${i}`)]);
      await ask(one, code);
    }
    await expectError(ask(dan, code), 409, 'requests_full');
  });

  it('cancelling a waiting request says gone in both feeds, and twice is fine', async () => {
    const { ana, bor, code, crawlId } = await anaAndBor();
    const { request } = await ask(bor, code);
    await expect(server.cancelJoinRequest(bor.token, request.id)).resolves.toBeUndefined();
    expect(server.requests.size).toBe(0);
    expect(await myChanges(bor, 3)).toEqual([
      { seq: 4, kind: 'join-request', id: request.id, gone: true },
    ]);
    expect((await crawlFeed(ana, crawlId, 4)).changes).toEqual([
      { seq: 5, kind: 'join-request', id: request.id, gone: true },
    ]);
    await server.cancelJoinRequest(bor.token, request.id);
    await server.cancelJoinRequest(bor.token, 'not-an-id');
    expect(await myChanges(bor, 4)).toEqual([]);
    // Nobody cancels another person's request.
    const again = await ask(bor, code);
    await server.cancelJoinRequest(ana.token, again.request.id);
    expect(server.requests.has(again.request.id)).toBe(true);
  });

  it('let in: a member record and gone for the crew, the crawl and a last record for the person', async () => {
    const { ana, bor, code, crawlId } = await anaAndBor();
    const { request } = await ask(bor, code);
    server.answerRequest(request.id, 'let-in');
    expect(server.requests.size).toBe(0);
    expect((await crawlFeed(ana, crawlId, 4)).changes).toMatchObject([
      { seq: 5, kind: 'member', id: bor.personId, record: { name: 'Bor', isAdmin: false } },
      { seq: 6, kind: 'join-request', id: request.id, gone: true },
    ]);
    expect(await myChanges(bor, 3)).toMatchObject([
      { seq: 4, kind: 'crawl', id: crawlId, record: { endedAt: null } },
      { seq: 5, kind: 'join-request', record: { status: 'let-in', memberCount: 2 } },
    ]);
    expect((await pull(bor, 0, { crawlId, after: 0 })).crawls[0]).toMatchObject({ status: 'ok' });
    expect(() => server.answerRequest(request.id, 'decline')).toThrow(/no waiting request/);
  });

  it('let in while in another crawl by now: the request goes, and nobody joins', async () => {
    const { ana, bor, code, crawlId } = await anaAndBor();
    const { request } = await ask(bor, code);
    const other = await withCrawl();
    server.deliver(other.crawlId, {
      crawlId: other.crawlId,
      personId: bor.personId,
      name: 'Bor',
      isAdmin: false,
      joinedAt: at(0),
    });
    server.answerRequest(request.id, 'let-in');
    expect(server.requests.size).toBe(0);
    expect((await crawlFeed(ana, crawlId, 4)).changes).toMatchObject([
      { seq: 5, kind: 'join-request', id: request.id, gone: true },
    ]);
    expect((await myChanges(bor, 3)).at(-1)).toMatchObject({
      kind: 'join-request',
      id: request.id,
      gone: true,
    });
  });

  it('declined: gone for the crew, declined for the person until they ask again or close it', async () => {
    const { ana, bor, code, crawlId } = await anaAndBor();
    const first = (await ask(bor, code)).request;
    server.answerRequest(first.id, 'decline');
    expect((await crawlFeed(ana, crawlId, 4)).changes).toEqual([
      { seq: 5, kind: 'join-request', id: first.id, gone: true },
    ]);
    expect(await myChanges(bor, 3)).toMatchObject([
      { seq: 4, kind: 'join-request', id: first.id, record: { status: 'declined' } },
    ]);
    // Asking again is a new request, and the declined one goes.
    const second = (await ask(bor, code)).request;
    expect(second.id).not.toBe(first.id);
    expect(await myChanges(bor, 4)).toMatchObject([
      { seq: 5, kind: 'join-request', id: first.id, gone: true },
      { seq: 6, kind: 'join-request', id: second.id, record: { status: 'waiting' } },
    ]);
    // Closing a declined one tells the person's feed only.
    server.answerRequest(second.id, 'decline');
    await server.cancelJoinRequest(bor.token, second.id);
    expect(await myChanges(bor, 7)).toEqual([
      { seq: 8, kind: 'join-request', id: second.id, gone: true },
    ]);
    expect((await crawlFeed(ana, crawlId, 7)).changes).toEqual([]);
  });

  it('the end tells a waiting person that it ended, and a declined one nothing', async () => {
    const { ana, bor, code, crawlId } = await anaAndBor();
    const cita = await signedIn();
    await push(cita, [setName('Cita')]);
    const waiting = (await ask(bor, code)).request;
    const declined = (await ask(cita, code)).request;
    server.answerRequest(declined.id, 'decline');
    await server.endCrawl(ana.token, crawlId);
    expect(server.requests.size).toBe(0);
    expect(await myChanges(bor, 3)).toMatchObject([
      { seq: 4, kind: 'join-request', id: waiting.id, record: { status: 'ended', code } },
    ]);
    expect(await myChanges(cita, 4)).toEqual([
      { seq: 5, kind: 'join-request', id: declined.id, gone: true },
    ]);
    // In the crawl's feed the waiting request is gone before the end's own records.
    expect((await crawlFeed(ana, crawlId, 6)).changes).toMatchObject([
      { seq: 7, kind: 'join-request', id: waiting.id, gone: true },
      { seq: 8, kind: 'crawl' },
      { seq: 9, kind: 'crawl-details', record: { inviteCode: null } },
    ]);
  });

  it('a change of who lets people in, and a new name, write a waiting request again', async () => {
    const { ana, bor, code, crawlId } = await anaAndBor();
    const { request } = await ask(bor, code);
    await server.changeCrawlSettings(ana.token, crawlId, { letsIn: 'members', name: 'Stag' });
    expect(await myChanges(bor, 3)).toMatchObject([
      { seq: 4, kind: 'join-request', record: { answeredBy: 'members', crawlName: 'Stag' } },
    ]);
    await push(bor, [setName('Boris')]);
    // The change of who lets people in wrote the request again for the members, too. Of the two
    // records only the newest is sent.
    expect((await crawlFeed(ana, crawlId, 6)).changes).toMatchObject([
      { seq: 7, skipped: true },
      { seq: 8, kind: 'join-request', id: request.id, record: { name: 'Boris' } },
    ]);
  });

  it('starting a crawl drops a waiting request', async () => {
    const { ana, bor, code, crawlId } = await anaAndBor();
    const { request } = await ask(bor, code);
    const [result] = await push(bor, [startCrawl()]);
    expect(result).toMatchObject({ status: 'accepted' });
    expect(server.requests.size).toBe(0);
    expect(await myChanges(bor, 3)).toMatchObject([
      { seq: 4, kind: 'join-request', id: request.id, gone: true },
      { seq: 5, kind: 'crawl' },
    ]);
    expect((await crawlFeed(ana, crawlId, 4)).changes).toEqual([
      { seq: 5, kind: 'join-request', id: request.id, gone: true },
    ]);
  });

  it("a person's data deleted: their request goes, and a crawl that goes ends its requests", async () => {
    const { ana, bor, code, crawlId } = await anaAndBor();
    const cita = await signedIn();
    await push(cita, [setName('Cita')]);
    const mine = (await ask(bor, code)).request;
    await ask(cita, code);
    await server.deleteMe(bor.token);
    expect((await crawlFeed(ana, crawlId, 5)).changes).toEqual([
      { seq: 6, kind: 'join-request', id: mine.id, gone: true },
    ]);
    // Ana was the only member: the crawl goes, and Cita does not wait for ever. Her last record
    // repeats the card she holds, never the crawl as it was at its end; only the name of the
    // starter, who has deleted her data, is not said again.
    await server.deleteMe(ana.token);
    expect(server.requests.size).toBe(0);
    expect(await myChanges(cita, 3)).toMatchObject([
      {
        seq: 4,
        kind: 'join-request',
        record: { status: 'ended', memberCount: 1, startedByName: null },
      },
    ]);
  });

  describe('answering', () => {
    // Ana's crawl with Bor in it as a plain member, and Cita, who has no device, waiting.
    async function crew() {
      const { ana, bor, crawlId } = await anaAndBor();
      server.deliver(crawlId, memberOf(crawlId, bor.personId, 'Bor'));
      const cita = server.someoneAsks(crawlId, 'Cita');
      return { ana, bor, crawlId, cita };
    }
    const answer = (
      device: SignedIn,
      crawlId: string,
      requestId: string,
      what: 'let-in' | 'decline',
    ) => server.answerJoinRequest(device.token, crawlId, requestId, { answer: what });

    it('an admin lets someone in: a member in the feed, the request gone, and a second answer refused', async () => {
      const { ana, crawlId, cita } = await crew();
      const before = (await crawlFeed(ana, crawlId)).position;
      await expect(answer(ana, crawlId, cita.requestId, 'let-in')).resolves.toEqual({});
      expect((await crawlFeed(ana, crawlId, before)).changes).toMatchObject([
        { kind: 'member', id: cita.personId, record: { name: 'Cita', isAdmin: false } },
        { kind: 'join-request', id: cita.requestId, gone: true },
      ]);
      expect(server.requests.has(cita.requestId)).toBe(false);
      await expectError(answer(ana, crawlId, cita.requestId, 'let-in'), 409, 'request_gone');
      await expectError(answer(ana, crawlId, cita.requestId, 'decline'), 409, 'request_gone');
    });

    it('a decline keeps the request as declined, gone from the crawl', async () => {
      const { ana, crawlId, cita } = await crew();
      const before = (await crawlFeed(ana, crawlId)).position;
      await answer(ana, crawlId, cita.requestId, 'decline');
      expect((await crawlFeed(ana, crawlId, before)).changes).toEqual([
        { seq: before + 1, kind: 'join-request', id: cita.requestId, gone: true },
      ]);
      expect(server.requests.get(cita.requestId)).toMatchObject({ status: 'declined' });
      await expectError(answer(ana, crawlId, cita.requestId, 'let-in'), 409, 'request_gone');
    });

    it('a plain member answers only when the crawl lets its members, and never someone removed earlier', async () => {
      const { ana, bor, crawlId, cita } = await crew();
      await expectError(answer(bor, crawlId, cita.requestId, 'let-in'), 403, 'not_admin');
      expect(server.requests.get(cita.requestId)).toMatchObject({ status: 'waiting' });
      await server.changeCrawlSettings(ana.token, crawlId, { letsIn: 'members' });
      const dora = server.someoneAsks(crawlId, 'Dora', { removedEarlier: true });
      await expectError(answer(bor, crawlId, dora.requestId, 'let-in'), 403, 'not_admin');
      await expect(answer(bor, crawlId, cita.requestId, 'let-in')).resolves.toEqual({});
      await expect(answer(ana, crawlId, dora.requestId, 'let-in')).resolves.toEqual({});
    });

    it("the checks come in the real API's order: member, on, the request waits, may answer", async () => {
      const { ana, bor, crawlId, cita } = await crew();
      const stranger = await signedIn();
      const elsewhere = server.crawlOf('Edo');
      const other = server.someoneAsks(elsewhere.crawlId, 'Fani');
      // Not a member: 404, whatever else is wrong.
      await expectError(
        answer(stranger, crawlId, cita.requestId, 'let-in'),
        404,
        'crawl_not_found',
      );
      await expectError(
        answer(stranger, newId(), cita.requestId, 'let-in'),
        404,
        'crawl_not_found',
      );
      // A request of another crawl, and one that is not there, for a member who may not answer.
      await expectError(answer(bor, crawlId, other.requestId, 'let-in'), 409, 'request_gone');
      await expectError(answer(bor, crawlId, 'nope', 'decline'), 409, 'request_gone');
      await expectError(answer(bor, crawlId, cita.requestId, 'decline'), 403, 'not_admin');
      await expectError(
        server.answerJoinRequest(ana.token, crawlId, cita.requestId, { answer: 'yes' } as never),
        400,
        'invalid_request',
      );
      await expectError(
        answer({ ...ana, token: 'nope' }, crawlId, cita.requestId, 'decline'),
        401,
        'token_invalid',
      );
      // Ended: before the request is looked at.
      await server.endCrawl(ana.token, crawlId);
      await expectError(answer(bor, crawlId, cita.requestId, 'let-in'), 409, 'crawl_ended');
      await expectError(answer(ana, crawlId, 'nope', 'let-in'), 409, 'crawl_ended');
    });

    it('letting in someone who is in another crawl by now drops the request and is refused', async () => {
      const { ana, crawlId, cita } = await crew();
      const elsewhere = server.crawlOf('Edo');
      server.deliver(elsewhere.crawlId, memberOf(elsewhere.crawlId, cita.personId, 'Cita'));
      await expectError(answer(ana, crawlId, cita.requestId, 'let-in'), 409, 'request_gone');
      expect(server.requests.has(cita.requestId)).toBe(false);
    });

    it('an answer that is applied and then lost is one answer', async () => {
      const { ana, crawlId, cita } = await crew();
      server.failNext('answerJoinRequest', new ApiUnreachableError('lost'), {
        afterApplying: true,
      });
      await expect(answer(ana, crawlId, cita.requestId, 'let-in')).rejects.toBeInstanceOf(
        ApiUnreachableError,
      );
      await expectError(answer(ana, crawlId, cita.requestId, 'let-in'), 409, 'request_gone');
    });
  });

  it('someoneAsks makes a waiting request of someone with no device, and requestCancelled takes it away', async () => {
    const { ana, crawlId } = await anaAndBor();
    const before = (await crawlFeed(ana, crawlId)).position;
    const { requestId, personId } = server.someoneAsks(crawlId, 'Cita');
    expect(server.persons.get(personId)).toEqual({ name: 'Cita' });
    expect(server.requests.get(requestId)).toMatchObject({ crawlId, personId, status: 'waiting' });
    expect((await crawlFeed(ana, crawlId, before)).changes).toMatchObject([
      { kind: 'join-request', id: requestId, record: { name: 'Cita', removedEarlier: false } },
    ]);
    server.requestCancelled(requestId);
    expect(server.requests.has(requestId)).toBe(false);
    // The record of a request that no longer waits is nobody's: its number alone is sent.
    expect((await crawlFeed(ana, crawlId, before)).changes).toEqual([
      { seq: before + 1, skipped: true },
      { seq: before + 2, kind: 'join-request', id: requestId, gone: true },
    ]);
    expect(() => server.requestCancelled(requestId)).toThrow(/no request/);
    await server.endCrawl(ana.token, crawlId);
    expect(() => server.someoneAsks(crawlId, 'Dora')).toThrow(/no crawl/);
  });

  it('crawlOf makes a crawl of someone with no device', async () => {
    const { crawlId, personId, code } = server.crawlOf('Cita');
    expect(server.persons.get(personId)).toEqual({ name: 'Cita' });
    expect(server.crawls.get(crawlId)).toMatchObject({ endedAt: null });
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
  });
});

describe('the script', () => {
  it('offline rejects every call and applies nothing, until it is off', async () => {
    const device = await signedIn();
    const other = await registration(await newDevice());
    const request = await tokenRequest(device);
    const action = setName('Ana');

    server.offline(true);
    const attempts = [
      server.registerDevice(other),
      server.challenge({ deviceId: device.deviceId }),
      server.token(request),
      push(device, [action]),
      pull(device),
    ];
    for (const attempt of await Promise.allSettled(attempts)) {
      expect(attempt).toMatchObject({ reason: expect.any(ApiUnreachableError) });
    }

    server.offline(false);
    expect([...server.persons]).toEqual([[device.personId, { name: null }]]);
    await expect(server.token(request)).resolves.toBeDefined();
    expect(await push(device, [action])).toEqual([accepted(action)]);
  });

  it('slow holds back every answer, an error too, until it is off', async () => {
    const device = await signedIn();
    jest.useFakeTimers();
    server.slow(5_000);
    const settled = jest.fn();
    const answer = push(device, [setName('Ana')]).then(settled);
    const error = server.challenge({ deviceId: newId() }).catch(settled);

    await jest.advanceTimersByTimeAsync(4_999);
    expect(settled).not.toHaveBeenCalled();
    expect(server.persons.get(device.personId)).toEqual({ name: 'Ana' });
    await jest.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledTimes(2);
    expect(settled).toHaveBeenCalledWith(expect.any(ApiResponseError));
    await Promise.all([answer, error]);

    server.slow(0);
    await pull(device);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('failNext rejects the next call of its kind, once, before it is applied', async () => {
    const device = await signedIn();
    const error = new ApiResponseError(500, null);
    const action = setName('Ana');
    server.failNext('push', error);

    await expect(pull(device)).resolves.toBeDefined();
    await expect(push(device, [action])).rejects.toBe(error);
    expect(server.persons.get(device.personId)).toEqual({ name: null });
    expect(await push(device, [action])).toEqual([accepted(action)]);
  });

  it('failNext twice rejects two calls, in order', async () => {
    const device = await signedIn();
    const errors = [new ApiUnreachableError('one'), new ApiUnreachableError('two')];
    for (const error of errors) server.failNext('pull', error);
    await expect(pull(device)).rejects.toBe(errors[0]);
    await expect(pull(device)).rejects.toBe(errors[1]);
    await expect(pull(device)).resolves.toBeDefined();
  });

  it('failNext after applying loses the answer of a push that was applied', async () => {
    const device = await withCrawl();
    const error = new ApiUnreachableError('lost');
    const name = setName('Bea');
    const start = startCrawl();
    server.failNext('push', error, { afterApplying: true });

    await expect(push(device, [name, start])).rejects.toBe(error);
    expect(server.persons.get(device.personId)).toEqual({ name: 'Bea' });
    server.crawlEnds(device.crawlId);
    expect(await push(device, [name, start])).toEqual([
      accepted(name),
      refused(start, 'already_in_crawl'),
    ]);
    expect((await pull(device)).person.position).toBe(5);
  });

  it('failNext after applying also loses an error answer', async () => {
    const device = await signedIn();
    const error = new ApiUnreachableError('lost');
    server.expireTokens();
    server.failNext('push', error, { afterApplying: true });
    await expect(push(device, [setName('Ana')])).rejects.toBe(error);
    expect(server.persons.get(device.personId)).toEqual({ name: null });
  });

  it('refuseNext refuses the next new action of its type and stores the answer', async () => {
    const device = await signedIn();
    const earlier = setName('Ana');
    await push(device, [earlier]);
    server.refuseNext('set-name', 'name_length');

    const start = startCrawl();
    const name = setName('Bea');
    const next = setName('Cene');
    expect(await push(device, [earlier, start, name, next])).toEqual([
      accepted(earlier),
      accepted(start),
      refused(name, 'name_length'),
      accepted(next),
    ]);
    expect(await push(device, [name])).toEqual([refused(name, 'name_length')]);
    expect(server.persons.get(device.personId)).toEqual({ name: 'Cene' });
  });

  it('rejectBatchesWith answers 400 to a push with a matching action, and applies nothing', async () => {
    const device = await signedIn();
    const good = setName('Ana');
    const bad = setName('Bea');
    server.rejectBatchesWith((action) => (action as ActionEnvelope).id === bad.id);

    await expectError(push(device, [good, bad]), 400, 'invalid_request');
    expect(server.persons.get(device.personId)).toEqual({ name: null });
    expect(await push(device, [good])).toEqual([accepted(good)]);

    server.rejectBatchesWith(null);
    expect(await push(device, [bad])).toEqual([accepted(bad)]);
  });

  it('expireTokens ends the tokens given so far', async () => {
    const device = await signedIn();
    server.expireTokens();
    await expectError(pull(device), 401, 'token_expired');
    await expect(pull({ ...device, token: await signIn(device) })).resolves.toBeDefined();
  });

  it('deleteMe deletes the caller with everything of theirs, and their token stops', async () => {
    const device = await withCrawl();
    await expect(server.deleteMe(device.token)).resolves.toBeUndefined();
    expect(server.persons.has(device.personId)).toBe(false);
    expect(server.crawls.has(device.crawlId)).toBe(false);
    await expectError(server.deleteMe(device.token), 401, 'token_invalid');
    await expectError(server.challenge({ deviceId: device.deviceId }), 404, 'device_unknown');
  });

  it('deleteMe can lose its answer after the person is gone', async () => {
    const device = await withCrawl();
    server.failNext('deleteMe', new ApiUnreachableError('lost'), { afterApplying: true });
    await expect(server.deleteMe(device.token)).rejects.toBeInstanceOf(ApiUnreachableError);
    expect(server.persons.has(device.personId)).toBe(false);
  });

  it('deleteMe needs a token the server knows', async () => {
    await expectError(server.deleteMe('nope'), 401, 'token_invalid');
  });

  it('forgetDevice deletes the person with everything of theirs', async () => {
    const device = await withCrawl();
    const other = await withCrawl('Bea');
    const action = setName('Cene');
    await push(device, [action]);
    const request = await tokenRequest(device);
    server.forgetDevice(device.deviceId);

    expect([...server.persons.keys()]).toEqual([other.personId]);
    expect([...server.crawls.keys()]).toEqual([other.crawlId]);
    await expectError(pull(device), 401, 'token_invalid');
    await expectError(server.token(request), 401, 'challenge_failed');
    await expectError(server.challenge({ deviceId: device.deviceId }), 404, 'device_unknown');

    // The same device registers again: the feed starts from 1 and no answer is remembered.
    await register(device);
    const again = { ...device, token: await signIn(device) };
    const answer = await pull(again, 0, { crawlId: device.crawlId, after: 0 });
    expect(answer.person).toMatchObject({ changes: [{ seq: 1 }], position: 1 });
    expect(answer.crawls).toEqual([{ crawlId: device.crawlId, status: 'unavailable' }]);
    expect(await push(again, [action])).toEqual([accepted(action)]);
    expect(server.persons.get(device.personId)).toEqual({ name: 'Cene' });
  });

  it('forgetDevice leaves a crawl that has another member, with a gone change', async () => {
    const ana = await withCrawl();
    const bea = await signedIn();
    const { crawlId } = ana;
    server.deliver(crawlId, memberOf(crawlId, bea.personId, 'Bea'));
    const { inviteCode } = server.details.get(crawlId)!;
    server.forgetDevice(ana.deviceId);
    // Who started it is then unknown, and the members are told.
    const { joinedAt } = memberOf(crawlId, bea.personId, 'Bea');
    expect((await crawlFeed(bea, crawlId, 4)).changes).toEqual([
      { seq: 5, kind: 'member', id: ana.personId, gone: true },
      // The last admin went: the member who has been there longest is one now.
      {
        seq: 6,
        kind: 'member',
        id: bea.personId,
        record: { crawlId, personId: bea.personId, name: null, isAdmin: true, joinedAt },
      },
      {
        seq: 7,
        kind: 'crawl-details',
        id: crawlId,
        record: { crawlId, inviteCode, letsIn: 'admins', startedByName: null },
      },
    ]);
  });

  it('forgetDevice passes the admin role to whoever has been there longest, on a tie the lowest ID', async () => {
    const ana = await withCrawl();
    const { crawlId } = ana;
    const [bea, cene, dora] = [await signedIn(), await signedIn(), await signedIn()];
    // Cene and Dora joined at the same moment, before Bea.
    const early = at(-HOUR);
    for (const device of [cene, dora]) {
      server.deliver(crawlId, { ...memberOf(crawlId, device.personId, 'X'), joinedAt: early });
    }
    server.deliver(crawlId, {
      ...memberOf(crawlId, bea.personId, 'Bea'),
      joinedAt: at(-2 * MINUTE),
    });
    // They all joined before Ana started, as far as the rows say: Ana is still the only admin.
    const first = [cene.personId, dora.personId].sort()[0]!;
    const before = (await crawlFeed(bea, crawlId)).position;
    server.forgetDevice(ana.deviceId);
    expect((await crawlFeed(bea, crawlId, before)).changes).toMatchObject([
      { kind: 'member', id: ana.personId, gone: true },
      { kind: 'member', id: first, record: { isAdmin: true, joinedAt: early } },
      { kind: 'crawl-details' },
    ]);
    // With an admin left, nothing passes on.
    const again = (await crawlFeed(bea, crawlId)).position;
    server.forgetDevice(bea.deviceId);
    expect((await crawlFeed(cene, crawlId, again)).changes).toEqual([
      { seq: again + 1, kind: 'member', id: bea.personId, gone: true },
    ]);
  });

  it("deliver adds a member to the crawl's feed", async () => {
    const ana = await withCrawl();
    const bea = await signedIn();
    const { crawlId } = ana;
    const record = memberOf(crawlId, bea.personId, 'Bea');
    server.deliver(crawlId, record);

    const change = { seq: 4, kind: 'member', id: bea.personId, record };
    expect((await crawlFeed(ana, crawlId, 3)).changes).toEqual([change]);
    expect((await crawlFeed(bea, crawlId, 3)).changes).toEqual([change]);
  });

  it('endCrawl ends the crawl for an admin, writes it to the feeds, and answers the same again', async () => {
    const ana = await withCrawl();
    const { crawlId } = ana;
    moveClock(MINUTE);
    const record = { id: crawlId, name: null, startedAt: at(0), endedAt: at(MINUTE) };
    await expect(server.endCrawl(ana.token, crawlId)).resolves.toEqual({ crawl: record });
    moveClock(MINUTE);
    await expect(server.endCrawl(ana.token, crawlId)).resolves.toEqual({ crawl: record });

    expect(server.crawls.get(crawlId)).toEqual(record);
    const change = { kind: 'crawl', id: crawlId, record };
    // In a person's own feed the record also says that they have not left.
    const mine = { ...change, record: { ...record, leftAt: null } };
    // The code goes with the end: the crawl's feed ends on its details, with none.
    expect((await crawlFeed(ana, crawlId, 3)).changes).toEqual([
      { seq: 4, ...change },
      {
        seq: 5,
        kind: 'crawl-details',
        id: crawlId,
        record: { crawlId, inviteCode: null, letsIn: 'admins', startedByName: 'Ana' },
      },
    ]);
    expect(server.details.get(crawlId)!.inviteCode).toBeNull();
    expect((await pull(ana, 3)).person.changes).toEqual([{ seq: 4, ...mine }]);
    expect(server.calls.filter(({ call }) => call === 'endCrawl')).toEqual([
      { call: 'endCrawl', body: { crawlId } },
      { call: 'endCrawl', body: { crawlId } },
    ]);
  });

  it('endCrawl is for an admin of the crawl only, with a token', async () => {
    const ana = await withCrawl();
    const bea = await signedIn();
    const { crawlId } = ana;
    await expectError(server.endCrawl(bea.token, crawlId), 404, 'crawl_not_found');
    await expectError(server.endCrawl(ana.token, newId()), 404, 'crawl_not_found');
    await expectError(server.endCrawl(ana.token, 'not-an-id'), 404, 'crawl_not_found');
    await expectError(server.endCrawl('nope', crawlId), 401, 'token_invalid');
    server.deliver(crawlId, memberOf(crawlId, bea.personId, 'Bea'));
    await expectError(server.endCrawl(bea.token, crawlId), 403, 'not_admin');
    expect(server.crawls.get(crawlId)?.endedAt).toBeNull();
  });

  it('endCrawl can lose its answer after the crawl has ended', async () => {
    const ana = await withCrawl();
    server.failNext('endCrawl', new ApiUnreachableError('lost'), { afterApplying: true });
    await expect(server.endCrawl(ana.token, ana.crawlId)).rejects.toBeInstanceOf(
      ApiUnreachableError,
    );
    expect(server.crawls.get(ana.crawlId)?.endedAt).not.toBeNull();
  });

  it("crawlEnds writes the ended crawl to the crawl's and every member's feed, once", async () => {
    const ana = await withCrawl();
    const bea = await signedIn();
    const { crawlId } = ana;
    server.deliver(crawlId, memberOf(crawlId, bea.personId, 'Bea'));
    moveClock(MINUTE);
    server.crawlEnds(crawlId);
    moveClock(MINUTE);
    server.crawlEnds(crawlId);

    const record = { id: crawlId, name: null, startedAt: at(0), endedAt: at(MINUTE) };
    expect(server.crawls.get(crawlId)).toEqual(record);
    const change = { kind: 'crawl', id: crawlId, record };
    const mine = { ...change, record: { ...record, leftAt: null } };
    expect((await crawlFeed(ana, crawlId, 4)).changes).toMatchObject([
      { seq: 5, ...change },
      { seq: 6, kind: 'crawl-details', record: { inviteCode: null } },
    ]);
    expect((await pull(ana, 3)).person.changes).toEqual([{ seq: 4, ...mine }]);
    expect((await pull(bea, 1)).person.changes).toEqual([{ seq: 2, ...mine }]);
  });

  it('dropFromCrawl makes the crawl unavailable to the person', async () => {
    const device = await withCrawl();
    const { crawlId } = device;
    server.dropFromCrawl(device.personId, crawlId);
    expect((await pull(device, 0, { crawlId, after: 0 })).crawls).toEqual([
      { crawlId, status: 'unavailable' },
    ]);
    const next = startCrawl();
    expect(await push(device, [next])).toEqual([accepted(next)]);
  });

  it("deliverGone ends a membership with a gone change in the crawl's feed", async () => {
    const ana = await withCrawl();
    const bea = await signedIn();
    const { crawlId } = ana;
    server.deliver(crawlId, memberOf(crawlId, bea.personId, 'Bea'));
    server.deliverGone(crawlId, 'member', bea.personId);

    expect((await crawlFeed(ana, crawlId, 4)).changes).toEqual([
      { seq: 5, kind: 'member', id: bea.personId, gone: true },
    ]);
    expect((await pull(bea, 0, { crawlId, after: 0 })).crawls).toEqual([
      { crawlId, status: 'unavailable' },
    ]);
  });

  it("deliverGone puts a gone crawl in the crawl's feed", async () => {
    const device = await withCrawl();
    const { crawlId } = device;
    server.deliverGone(crawlId, 'crawl', crawlId);
    expect((await crawlFeed(device, crawlId, 3)).changes).toEqual([
      { seq: 4, kind: 'crawl', id: crawlId, gone: true },
    ]);
  });

  it("deliverCrawlGone puts a gone crawl in the person's feed", async () => {
    const device = await withCrawl();
    const { crawlId, personId } = device;
    server.deliverCrawlGone(personId, crawlId);
    expect((await pull(device, 3)).person.changes).toEqual([
      { seq: 4, kind: 'crawl', id: crawlId, gone: true },
    ]);
  });

  it('deliverRaw numbers any change in the feed of a person or a crawl', async () => {
    const device = await withCrawl();
    const { crawlId, personId } = device;
    const change = { kind: 'photo', id: newId(), gone: true };
    server.deliverRaw(personId, change);
    server.deliverRaw(crawlId, change);
    expect((await pull(device, 3)).person).toMatchObject({
      changes: [{ seq: 4, skipped: true }],
      position: 4,
    });
    expect((await crawlFeed(device, crawlId, 3)).changes).toEqual([{ seq: 4, skipped: true }]);
    const unknown = newId();
    expect(() => server.deliverRaw(unknown, change)).toThrow(unknown);
  });

  it("corruptNextPull changes the next pull's answer, once", async () => {
    const device = await signedIn();
    const answer = await pull(device);
    // Not an answer the schema allows.
    const broken = { ...answer, person: { ...answer.person, position: -1 } };
    server.corruptNextPull((response) => {
      expect(response).toEqual(answer);
      return broken;
    });
    expect(await pull(device)).toEqual(broken);
    expect(await pull(device)).toEqual(answer);
  });

  it('throws for a crawl, a person or a device it does not know', async () => {
    const { crawlId, personId } = await withCrawl();
    const other = await signedIn();
    const unknown = newId();
    expect(() => server.deliver(unknown, memberOf(unknown, personId, 'Ana'))).toThrow(unknown);
    expect(() => server.deliver(crawlId, memberOf(crawlId, unknown, 'Bea'))).toThrow(unknown);
    expect(() => server.deliver(crawlId, memberOf(unknown, personId, 'Ana'))).toThrow(unknown);
    expect(() => server.deliverGone(unknown, 'member', personId)).toThrow(unknown);
    expect(() => server.deliverGone(unknown, 'crawl', unknown)).toThrow(unknown);
    expect(() => server.deliverCrawlGone(unknown, crawlId)).toThrow(unknown);
    expect(() => server.crawlEnds(unknown)).toThrow(unknown);
    expect(() => server.dropFromCrawl(personId, unknown)).toThrow(unknown);
    expect(() => server.dropFromCrawl(unknown, crawlId)).toThrow(unknown);
    expect(() => server.dropFromCrawl(other.personId, crawlId)).toThrow(other.personId);
    expect(() => server.forgetDevice(unknown)).toThrow(unknown);
  });

  it('calls keeps every call in order, a rejected one too, as it was sent', async () => {
    const device = await signedIn();
    expect(server.calls.map((c) => c.call)).toEqual(['registerDevice', 'challenge', 'token']);
    expect(server.calls[1]!.body).toEqual({ deviceId: device.deviceId });

    server.offline(true);
    const action = setName(' Ana ');
    const body = { sentAt: nowIso(), actions: [action] };
    await expect(server.push(device.token, body)).rejects.toThrow(ApiUnreachableError);
    body.actions = [];
    expect(server.calls.slice(3)).toEqual([
      { call: 'push', body: { sentAt: at(0), actions: [action] } },
    ]);
  });
});

// Ana's crawl with Bor and Cita in it, let in through their requests: Bor first.
async function crew() {
  const ana = await withCrawl();
  const { crawlId } = ana;
  const code = server.details.get(crawlId)!.inviteCode!;
  const join = async (name: string) => {
    const device = await signedIn();
    await push(device, [setName(name)]);
    moveClock(MINUTE);
    const requestId = newId();
    await server.askToJoin(device.token, { requestId, code });
    server.answerRequest(requestId, 'let-in');
    return device;
  };
  const bor = await join('Bor');
  const cita = await join('Cita');
  moveClock(MINUTE);
  return { ana, bor, cita, crawlId, code };
}

describe('leaving and being removed', () => {
  const leave = (device: SignedIn, crawlId: string) => server.leaveCrawl(device.token, crawlId);
  const myChanges = async (device: SignedIn, after: number) =>
    (await pull(device, after)).person.changes;
  const lastOfMine = async (device: SignedIn) => (await pull(device)).person.changes.at(-1);
  const crawlPage = async (device: SignedIn, crawlId: string, after = 0) =>
    (await pull(device, 0, { crawlId, after })).crawls[0]!;

  it('a plain member leaves: gone for the others, and their own feed says when they left', async () => {
    const { ana, bor, crawlId } = await crew();
    const before = (await crawlFeed(ana, crawlId)).position;
    const mine = (await pull(bor)).person.position;
    const answer = await leave(bor, crawlId);
    expect(answer).toEqual({
      crawl: { id: crawlId, name: null, startedAt: at(0), endedAt: null, leftAt: at(3 * MINUTE) },
    });
    expect((await crawlFeed(ana, crawlId, before)).changes).toEqual([
      { seq: before + 1, kind: 'member', id: bor.personId, gone: true },
    ]);
    expect(await myChanges(bor, mine)).toEqual([
      { seq: mine + 1, kind: 'crawl', id: crawlId, record: answer.crawl },
    ]);
    expect(server.members.get(crawlId)!.has(bor.personId)).toBe(false);
    expect(server.pastMembers.get(crawlId)!.get(bor.personId)).toMatchObject({
      how: 'left',
      feedSeqAt: before + 1,
    });
  });

  it('the leaver reads the feed up to where they left and nothing after, until the crawl ends', async () => {
    const { ana, bor, crawlId } = await crew();
    await leave(bor, crawlId);
    const cap = server.pastMembers.get(crawlId)!.get(bor.personId)!.feedSeqAt;
    server.settingsChange(crawlId, { name: 'Later' });
    server.someoneAsks(crawlId, 'Dora');

    // The cap stands in for the feed's last number: as the position, for "more", and for a
    // position beyond it, which starts the feed again.
    expect(await crawlPage(bor, crawlId, cap)).toEqual({
      crawlId,
      status: 'ok',
      changes: [],
      position: cap,
      more: false,
    });
    const all = await crawlPage(bor, crawlId, 0);
    expect(all).toMatchObject({ position: cap, more: false });
    expect(all.status === 'ok' && all.changes.map(({ seq }) => seq)).toEqual(
      Array.from({ length: cap }, (_, i) => i + 1),
    );
    expect(JSON.stringify(all)).not.toContain('Later');
    expect(JSON.stringify(all)).not.toContain('Dora');
    const beyond = await crawlPage(bor, crawlId, cap + 2);
    expect(beyond.status === 'ok' && beyond.changes[0]!.seq).toBe(1);
    server.setPageSize(2);
    expect(await crawlPage(bor, crawlId, cap - 2)).toMatchObject({ position: cap, more: false });
    expect(await crawlPage(bor, crawlId, cap - 3)).toMatchObject({ position: cap - 1, more: true });
    server.setPageSize(FEED_PAGE_SIZE);
    // Their own feed has nothing of what happened since.
    const mine = (await pull(bor)).person.position;

    // The end opens all of it, and tells them with the time they left.
    moveClock(HOUR);
    await server.endCrawl(await signIn(ana), crawlId);
    const late = { ...bor, token: await signIn(bor) };
    const rest = await crawlPage(late, crawlId, cap);
    expect(rest.status === 'ok' && rest.changes.length).toBeGreaterThan(0);
    expect(JSON.stringify(rest)).toContain('Later');
    expect(await myChanges(late, mine)).toEqual([
      {
        seq: mine + 1,
        kind: 'crawl',
        id: crawlId,
        record: {
          id: crawlId,
          name: 'Later',
          startedAt: at(0),
          endedAt: at(3 * MINUTE + HOUR),
          leftAt: at(3 * MINUTE),
        },
      },
    ]);
  });

  it('a repeated leave answers with the record the leaver has, and anyone else gets 404', async () => {
    const { bor, cita, crawlId } = await crew();
    const first = await leave(bor, crawlId);
    server.settingsChange(crawlId, { name: 'Later' });
    await expect(leave(bor, crawlId)).resolves.toEqual(first);
    const stranger = await signedIn();
    await expectError(leave(stranger, crawlId), 404, 'crawl_not_found');
    await expectError(leave(bor, newId()), 404, 'crawl_not_found');
    server.memberRemoved(crawlId, cita.personId);
    await expectError(leave(cita, crawlId), 404, 'crawl_not_found');
  });

  it('a member of an ended crawl cannot leave it, and someone who left it is answered as before', async () => {
    const { ana, bor, cita, crawlId } = await crew();
    await leave(bor, crawlId);
    await server.endCrawl(ana.token, crawlId);
    await expectError(leave(cita, crawlId), 409, 'crawl_ended');
    await expect(leave(bor, crawlId)).resolves.toMatchObject({
      crawl: { leftAt: at(3 * MINUTE), endedAt: at(3 * MINUTE) },
    });
  });

  it('the only admin leaves: the member who has been there longest becomes an admin', async () => {
    const { ana, bor, cita, crawlId } = await crew();
    const before = (await crawlFeed(bor, crawlId)).position;
    await leave(ana, crawlId);
    expect((await crawlFeed(cita, crawlId, before)).changes).toMatchObject([
      { kind: 'member', id: ana.personId, gone: true },
      { kind: 'member', id: bor.personId, record: { name: 'Bor', isAdmin: true } },
    ]);
    // The leaver's copy ends with the role passed on.
    expect(server.pastMembers.get(crawlId)!.get(ana.personId)!.feedSeqAt).toBe(before + 2);
    expect(server.members.get(crawlId)!.get(bor.personId)).toMatchObject({ isAdmin: true });
    expect(server.crawls.get(crawlId)!.endedAt).toBeNull();
  });

  it('the last member leaves: the crawl ends, and everyone who left gets the end with their own time', async () => {
    const { ana, bor, cita, crawlId, code } = await crew();
    await leave(bor, crawlId);
    moveClock(MINUTE);
    await leave(cita, crawlId);
    moveClock(MINUTE);
    const dora = server.someoneAsks(crawlId, 'Dora');
    const answer = await leave(ana, crawlId);
    const ended = at(5 * MINUTE);
    expect(answer.crawl).toMatchObject({ leftAt: ended, endedAt: ended });
    expect(server.crawls.get(crawlId)!.endedAt).toBe(ended);
    expect(server.details.get(crawlId)!.inviteCode).toBeNull();
    expect(server.requests.has(dora.requestId)).toBe(false);
    expect(await lastOfMine(ana)).toMatchObject({ record: { leftAt: ended, endedAt: ended } });
    expect(await lastOfMine(bor)).toMatchObject({
      record: { leftAt: at(3 * MINUTE), endedAt: ended },
    });
    expect(await lastOfMine(cita)).toMatchObject({
      record: { leftAt: at(4 * MINUTE), endedAt: ended },
    });
    // Everyone reads the whole feed, which ends on the crawl's last records.
    const feed = await crawlFeed(bor, crawlId);
    expect(feed.changes.slice(-4)).toMatchObject([
      { kind: 'member', id: ana.personId, gone: true },
      { kind: 'join-request', id: dora.requestId, gone: true },
      { kind: 'crawl', record: { endedAt: ended } },
      { kind: 'crawl-details', record: { inviteCode: null } },
    ]);
    await expectError(server.lookUpInvite(bor.token, { code }), 404, 'invite_not_found');
  });

  it('someone who left asks again and comes back as a plain member who reads everything', async () => {
    const { ana, bor, crawlId, code } = await crew();
    await leave(bor, crawlId);
    server.settingsChange(crawlId, { name: 'Later' });
    const requestId = newId();
    await server.askToJoin(bor.token, { requestId, code });
    expect((await crawlFeed(ana, crawlId)).changes.at(-1)).toMatchObject({
      kind: 'join-request',
      record: { name: 'Bor', removedEarlier: false },
    });
    const mine = (await pull(bor)).person.position;
    await server.answerJoinRequest(ana.token, crawlId, requestId, { answer: 'let-in' });
    expect(server.pastMembers.get(crawlId)!.has(bor.personId)).toBe(false);
    expect(await myChanges(bor, mine)).toMatchObject([
      { kind: 'crawl', id: crawlId, record: { name: 'Later', leftAt: null } },
      { kind: 'join-request', record: { status: 'let-in' } },
    ]);
    const feed = await crawlFeed(bor, crawlId);
    expect(feed.position).toBe((await crawlFeed(ana, crawlId)).position);
  });

  it('removed: the crawl is gone for them, with a removal record, and closed from then on', async () => {
    const { ana, bor, crawlId } = await crew();
    server.settingsChange(crawlId, { name: 'Stag night' });
    const before = (await crawlFeed(ana, crawlId)).position;
    const mine = (await pull(bor)).person.position;
    server.memberRemoved(crawlId, bor.personId);
    expect((await crawlFeed(ana, crawlId, before)).changes).toEqual([
      { seq: before + 1, kind: 'member', id: bor.personId, gone: true },
    ]);
    expect(await myChanges(bor, mine)).toEqual([
      { seq: mine + 1, kind: 'crawl', id: crawlId, gone: true },
      {
        seq: mine + 2,
        kind: 'removal',
        id: crawlId,
        record: {
          crawlId,
          crawlName: 'Stag night',
          crawlStartedAt: at(0),
          removedAt: at(3 * MINUTE),
        },
      },
    ]);
    expect(await crawlPage(bor, crawlId)).toEqual({ crawlId, status: 'unavailable' });
    // Nothing when it ends either.
    await server.endCrawl(ana.token, crawlId);
    expect(await myChanges(bor, mine + 2)).toEqual([]);
    expect(await crawlPage(bor, crawlId)).toEqual({ crawlId, status: 'unavailable' });
    expect(() => server.memberRemoved(crawlId, bor.personId)).toThrow(bor.personId);
  });

  it('nobody removes an admin, by the script either', async () => {
    const { ana, crawlId } = await crew();
    expect(() => server.memberRemoved(crawlId, ana.personId)).toThrow('admin');
    expect(() => server.memberLeaves(newId(), ana.personId)).toThrow();
  });

  it('someone removed who asks again is marked so, is an admin’s to answer, and is told nothing newer', async () => {
    const { ana, bor, cita, crawlId, code } = await crew();
    server.memberRemoved(crawlId, bor.personId);
    server.settingsChange(crawlId, { letsIn: 'members' });
    const requestId = newId();
    const asked = await server.askToJoin(bor.token, { requestId, code });
    expect(asked.request).toMatchObject({
      answeredBy: 'admins',
      memberCount: 0,
      crawlName: null,
      startedByName: null,
    });
    expect((await crawlFeed(ana, crawlId)).changes.at(-1)).toMatchObject({
      kind: 'join-request',
      record: { name: 'Bor', removedEarlier: true },
    });
    const told = (await pull(bor)).person.position;
    await expectError(
      server.answerJoinRequest(cita.token, crawlId, requestId, { answer: 'let-in' }),
      403,
      'not_admin',
    );
    // A change of who lets people in writes them nothing, and a decline tells them only that.
    server.settingsChange(crawlId, { letsIn: 'admins', name: 'Later' });
    server.someoneAsks(crawlId, 'Dora');
    await server.answerJoinRequest(ana.token, crawlId, requestId, { answer: 'decline' });
    expect(await myChanges(bor, told)).toEqual([
      {
        seq: told + 1,
        kind: 'join-request',
        id: requestId,
        record: { ...asked.request, status: 'declined' },
      },
    ]);

    // An admin lets them back in: a plain member again, no longer "removed earlier".
    // Their record still says an admin answered, whoever lets people in by then.
    server.settingsChange(crawlId, { letsIn: 'members' });
    const again = newId();
    await server.askToJoin(bor.token, { requestId: again, code });
    const asking = (await pull(bor)).person.position;
    await server.answerJoinRequest(ana.token, crawlId, again, { answer: 'let-in' });
    expect(server.pastMembers.get(crawlId)!.has(bor.personId)).toBe(false);
    expect(await myChanges(bor, asking)).toContainEqual(
      expect.objectContaining({
        kind: 'join-request',
        id: again,
        record: expect.objectContaining({ status: 'let-in', answeredBy: 'admins' }),
      }),
    );
    expect((await crawlPage(bor, crawlId)).status).toBe('ok');
  });

  it('the last member deletes their data: a crawl others left ends and stays for them', async () => {
    const { ana, bor, cita, crawlId } = await crew();
    await leave(bor, crawlId);
    await leave(cita, crawlId);
    server.forgetDevice(ana.deviceId);
    expect(server.crawls.get(crawlId)!.endedAt).not.toBeNull();
    expect(await lastOfMine(bor)).toMatchObject({
      kind: 'crawl',
      record: { leftAt: at(3 * MINUTE), endedAt: at(3 * MINUTE) },
    });
    const feed = await crawlFeed(bor, crawlId);
    expect(feed.changes.at(-1)).toMatchObject({
      kind: 'crawl-details',
      record: { inviteCode: null, startedByName: null },
    });

    // The crawl goes with the last person who could read it.
    server.forgetDevice(bor.deviceId);
    expect(server.crawls.has(crawlId)).toBe(true);
    server.forgetDevice(cita.deviceId);
    expect(server.crawls.has(crawlId)).toBe(false);
  });

  it('the last member deletes their data: a crawl only a removed person knew is deleted', async () => {
    const { ana, bor, cita, crawlId } = await crew();
    server.memberRemoved(crawlId, bor.personId);
    server.memberRemoved(crawlId, cita.personId);
    const mine = (await pull(bor)).person.position;
    server.forgetDevice(ana.deviceId);
    expect(server.crawls.has(crawlId)).toBe(false);
    expect(await myChanges(bor, mine)).toEqual([]);
  });

  it('a leave whose answer is lost was made all the same', async () => {
    const { bor, crawlId } = await crew();
    server.failNext('leaveCrawl', new ApiUnreachableError('lost'), { afterApplying: true });
    await expect(leave(bor, crawlId)).rejects.toThrow(ApiUnreachableError);
    expect(server.members.get(crawlId)!.has(bor.personId)).toBe(false);
    await expect(leave(bor, crawlId)).resolves.toMatchObject({ crawl: { leftAt: at(3 * MINUTE) } });
  });
});

describe('what an admin does to the crew', () => {
  const remove = (device: SignedIn, crawlId: string, personId: string) =>
    server.removeMember(device.token, crawlId, personId);
  const makeAdmin = (device: SignedIn, crawlId: string, personId: string) =>
    server.makeAdmin(device.token, crawlId, personId);
  const stepDown = (device: SignedIn, crawlId: string) => server.stepDown(device.token, crawlId);
  const crawlPage = async (device: SignedIn, crawlId: string, after = 0) =>
    (await pull(device, 0, { crawlId, after })).crawls[0]!;
  // Every feed's last number: a call that changes nothing leaves them as they are.
  const written = async (crawlId: string, ...devices: SignedIn[]) => [
    (await crawlFeed(devices[0]!, crawlId)).position,
    ...(await Promise.all(devices.map(async (device) => (await pull(device)).person.position))),
  ];
  const roleOf = (crawlId: string, { personId }: Device) =>
    server.members.get(crawlId)!.get(personId)?.isAdmin;

  describe('removing a member', () => {
    it('takes the member away for both who stay, and leaves the removed person only the notice', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      server.settingsChange(crawlId, { name: 'Stag night' });
      const before = (await crawlFeed(ana, crawlId)).position;
      const mine = (await pull(bor)).person.position;
      const others = await written(crawlId, ana, cita);

      await expect(remove(ana, crawlId, bor.personId)).resolves.toEqual({});

      expect(server.calls.at(-1)).toEqual({
        call: 'removeMember',
        body: { crawlId, personId: bor.personId },
      });
      for (const device of [ana, cita]) {
        expect((await crawlFeed(device, crawlId, before)).changes).toEqual([
          { seq: before + 1, kind: 'member', id: bor.personId, gone: true },
        ]);
      }
      expect((await pull(bor, mine)).person.changes).toEqual([
        { seq: mine + 1, kind: 'crawl', id: crawlId, gone: true },
        {
          seq: mine + 2,
          kind: 'removal',
          id: crawlId,
          record: {
            crawlId,
            crawlName: 'Stag night',
            crawlStartedAt: at(0),
            removedAt: at(3 * MINUTE),
          },
        },
      ]);
      expect(await crawlPage(bor, crawlId)).toEqual({ crawlId, status: 'unavailable' });
      expect(server.members.get(crawlId)!.has(bor.personId)).toBe(false);
      expect(server.pastMembers.get(crawlId)!.get(bor.personId)).toEqual({
        how: 'removed',
        at: at(3 * MINUTE),
        feedSeqAt: before + 1,
      });
      // Nothing in the own feed of anyone who stays.
      expect((await written(crawlId, ana, cita)).slice(1)).toEqual(others.slice(1));
    });

    it('does what the script’s removal does', async () => {
      const byCall = await crew();
      await remove(byCall.ana, byCall.crawlId, byCall.bor.personId);
      const called = {
        crawl: (await crawlFeed(byCall.ana, byCall.crawlId)).changes.map(({ seq }) => seq),
        person: (await pull(byCall.bor)).person.changes.map((change) =>
          'kind' in change ? change.kind : null,
        ),
        past: server.pastMembers.get(byCall.crawlId)!.get(byCall.bor.personId)!.how,
      };

      setClock(() => new Date(START));
      server = createFakeServer();
      const byScript = await crew();
      server.memberRemoved(byScript.crawlId, byScript.bor.personId);
      expect({
        crawl: (await crawlFeed(byScript.ana, byScript.crawlId)).changes.map(({ seq }) => seq),
        person: (await pull(byScript.bor)).person.changes.map((change) =>
          'kind' in change ? change.kind : null,
        ),
        past: server.pastMembers.get(byScript.crawlId)!.get(byScript.bor.personId)!.how,
      }).toEqual(called);
    });

    it('someone who is not in the crawl gets 404 before anything else', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      const stranger = await signedIn();
      await expectError(remove(stranger, crawlId, bor.personId), 404, 'crawl_not_found');
      await expectError(remove(stranger, crawlId, ana.personId), 404, 'crawl_not_found');
      await expectError(remove(ana, newId(), bor.personId), 404, 'crawl_not_found');
      // Someone who left, and someone who was removed.
      await server.leaveCrawl(cita.token, crawlId);
      await expectError(remove(cita, crawlId, ana.personId), 404, 'crawl_not_found');
      await remove(ana, crawlId, bor.personId);
      await expectError(remove(bor, crawlId, ana.personId), 404, 'crawl_not_found');
      // Also of a crawl that has ended.
      await server.endCrawl(ana.token, crawlId);
      await expectError(remove(stranger, crawlId, ana.personId), 404, 'crawl_not_found');
      expect(server.members.get(crawlId)!.has(ana.personId)).toBe(true);
    });

    it('an ended crawl comes before what is wrong with the target or the caller', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      await server.endCrawl(ana.token, crawlId);
      await expectError(remove(ana, crawlId, bor.personId), 409, 'crawl_ended');
      await expectError(remove(ana, crawlId, ana.personId), 409, 'crawl_ended');
      await expectError(remove(bor, crawlId, ana.personId), 409, 'crawl_ended');
      await expectError(remove(bor, crawlId, cita.personId), 409, 'crawl_ended');
      await expectError(remove(ana, crawlId, newId()), 409, 'crawl_ended');
      expect(server.members.get(crawlId)!.size).toBe(3);
    });

    it('nobody removes an admin, themselves included, and that comes before who asks', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      const before = await written(crawlId, ana, bor, cita);
      // Herself.
      await expectError(remove(ana, crawlId, ana.personId), 403, 'target_is_admin');
      // A plain member who tries is told about the target, not about themselves.
      await expectError(remove(bor, crawlId, ana.personId), 403, 'target_is_admin');
      server.memberMadeAdmin(crawlId, bor.personId);
      await expectError(remove(ana, crawlId, bor.personId), 403, 'target_is_admin');
      expect(server.members.get(crawlId)!.size).toBe(3);
      expect((await written(crawlId, ana, bor, cita)).slice(1)).toEqual(before.slice(1));
    });

    it('only an admin removes: a plain member gets 403, also for someone who is not there', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      const before = await written(crawlId, ana, bor, cita);
      await expectError(remove(bor, crawlId, cita.personId), 403, 'not_admin');
      await expectError(remove(bor, crawlId, bor.personId), 403, 'not_admin');
      await expectError(remove(bor, crawlId, newId()), 403, 'not_admin');
      await expectError(remove(bor, crawlId, 'nobody'), 403, 'not_admin');
      expect(await written(crawlId, ana, bor, cita)).toEqual(before);
    });

    it('a target who is not in the crawl is done, and nothing is written', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      await remove(ana, crawlId, bor.personId);
      await server.leaveCrawl(cita.token, crawlId);
      const stranger = await signedIn();
      const before = await written(crawlId, ana, bor, cita, stranger);
      const past = structuredClone([...server.pastMembers.get(crawlId)!]);

      // Removed already, gone by themselves, never there, and no ID at all.
      for (const target of [bor.personId, cita.personId, stranger.personId, newId(), 'nobody']) {
        await expect(remove(ana, crawlId, target)).resolves.toEqual({});
      }

      expect(await written(crawlId, ana, bor, cita, stranger)).toEqual(before);
      expect([...server.pastMembers.get(crawlId)!]).toEqual(past);
    });

    it('an ID typed in capitals is the same person', async () => {
      const { ana, bor, crawlId } = await crew();
      await remove(ana, crawlId, bor.personId.toUpperCase());
      expect(server.members.get(crawlId)!.has(bor.personId)).toBe(false);
      expect((await pull(bor)).person.changes.at(-1)).toMatchObject({ kind: 'removal' });
    });

    it('a removal whose answer is lost was made all the same, and sent again is done', async () => {
      const { ana, bor, crawlId } = await crew();
      server.failNext('removeMember', new ApiUnreachableError('lost'), { afterApplying: true });
      await expect(remove(ana, crawlId, bor.personId)).rejects.toThrow(ApiUnreachableError);
      expect(server.members.get(crawlId)!.has(bor.personId)).toBe(false);
      const before = await written(crawlId, ana, bor);
      await expect(remove(ana, crawlId, bor.personId)).resolves.toEqual({});
      expect(await written(crawlId, ana, bor)).toEqual(before);
    });

    it('needs a token', async () => {
      const { bor, crawlId } = await crew();
      await expectError(server.removeMember('nobody', crawlId, bor.personId), 401, 'token_invalid');
      await expectError(server.makeAdmin('nobody', crawlId, bor.personId), 401, 'token_invalid');
      await expectError(server.stepDown('nobody', crawlId), 401, 'token_invalid');
    });
  });

  describe('making a member an admin', () => {
    it('writes the member with the role to the crawl’s feed, for everyone in it, and to nobody’s own', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      const before = await written(crawlId, ana, bor, cita);

      await expect(makeAdmin(ana, crawlId, bor.personId)).resolves.toEqual({});

      expect(server.calls.at(-1)).toEqual({
        call: 'makeAdmin',
        body: { crawlId, personId: bor.personId },
      });
      for (const device of [ana, bor, cita]) {
        expect((await crawlFeed(device, crawlId, before[0])).changes).toEqual([
          {
            seq: before[0]! + 1,
            kind: 'member',
            id: bor.personId,
            record: {
              crawlId,
              personId: bor.personId,
              name: 'Bor',
              isAdmin: true,
              joinedAt: at(MINUTE),
            },
          },
        ]);
      }
      expect((await written(crawlId, ana, bor, cita)).slice(1)).toEqual(before.slice(1));
      expect(roleOf(crawlId, ana)).toBe(true);

      // One among equals: the new admin makes the next.
      await expect(makeAdmin(bor, crawlId, cita.personId)).resolves.toEqual({});
      expect(roleOf(crawlId, cita)).toBe(true);
    });

    it('someone who is an admin already is done, and nothing is written', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      await makeAdmin(ana, crawlId, bor.personId);
      const before = await written(crawlId, ana, bor, cita);
      await expect(makeAdmin(ana, crawlId, bor.personId)).resolves.toEqual({});
      await expect(makeAdmin(ana, crawlId, ana.personId)).resolves.toEqual({});
      await expect(makeAdmin(bor, crawlId, ana.personId.toUpperCase())).resolves.toEqual({});
      expect(await written(crawlId, ana, bor, cita)).toEqual(before);
    });

    it('the checks come in the real order: 404, ended, the target is gone, no admin, and only then done', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      const stranger = await signedIn();
      const before = await written(crawlId, ana, bor, cita);

      await expectError(makeAdmin(stranger, crawlId, bor.personId), 404, 'crawl_not_found');
      await expectError(makeAdmin(stranger, crawlId, stranger.personId), 404, 'crawl_not_found');
      await expectError(makeAdmin(ana, newId(), bor.personId), 404, 'crawl_not_found');
      // A target who is not in the crawl, for a plain member too: before who asks.
      for (const caller of [ana, bor]) {
        await expectError(makeAdmin(caller, crawlId, stranger.personId), 409, 'member_gone');
        await expectError(makeAdmin(caller, crawlId, newId()), 409, 'member_gone');
        await expectError(makeAdmin(caller, crawlId, 'nobody'), 409, 'member_gone');
      }
      // A plain member makes nobody an admin, and gets no 200 for someone who is one.
      await expectError(makeAdmin(bor, crawlId, cita.personId), 403, 'not_admin');
      await expectError(makeAdmin(bor, crawlId, bor.personId), 403, 'not_admin');
      await expectError(makeAdmin(bor, crawlId, ana.personId), 403, 'not_admin');
      expect(await written(crawlId, ana, bor, cita)).toEqual(before);
      expect(roleOf(crawlId, bor)).toBe(false);

      // Someone who was removed is gone, and is no member who may ask.
      await server.removeMember(ana.token, crawlId, cita.personId);
      await expectError(makeAdmin(ana, crawlId, cita.personId), 409, 'member_gone');
      await expectError(makeAdmin(cita, crawlId, bor.personId), 404, 'crawl_not_found');

      await server.endCrawl(ana.token, crawlId);
      await expectError(makeAdmin(ana, crawlId, bor.personId), 409, 'crawl_ended');
      await expectError(makeAdmin(ana, crawlId, ana.personId), 409, 'crawl_ended');
      await expectError(makeAdmin(bor, crawlId, newId()), 409, 'crawl_ended');
      await expectError(makeAdmin(stranger, crawlId, bor.personId), 404, 'crawl_not_found');
    });
  });

  describe('stepping down', () => {
    it('writes the caller without the role to the crawl’s feed, and they stay a member', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      await makeAdmin(ana, crawlId, bor.personId);
      const before = await written(crawlId, ana, bor, cita);

      await expect(stepDown(ana, crawlId)).resolves.toEqual({});

      expect(server.calls.at(-1)).toEqual({ call: 'stepDown', body: { crawlId } });
      for (const device of [ana, bor, cita]) {
        expect((await crawlFeed(device, crawlId, before[0])).changes).toEqual([
          {
            seq: before[0]! + 1,
            kind: 'member',
            id: ana.personId,
            record: {
              crawlId,
              personId: ana.personId,
              name: 'Ana',
              isAdmin: false,
              joinedAt: at(0),
            },
          },
        ]);
      }
      expect((await written(crawlId, ana, bor, cita)).slice(1)).toEqual(before.slice(1));
      expect(roleOf(crawlId, ana)).toBe(false);
      expect(roleOf(crawlId, bor)).toBe(true);
      // She is a plain member from now on.
      await expectError(remove(ana, crawlId, cita.personId), 403, 'not_admin');
    });

    it('the only admin cannot, and a member who is no admin is done with nothing written', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      const before = await written(crawlId, ana, bor, cita);
      await expectError(stepDown(ana, crawlId), 409, 'only_admin');
      await expect(stepDown(bor, crawlId)).resolves.toEqual({});
      expect(await written(crawlId, ana, bor, cita)).toEqual(before);
      expect(roleOf(crawlId, ana)).toBe(true);

      // Of two, one may; the one who is left may not, and the first is done when asked again.
      await makeAdmin(ana, crawlId, bor.personId);
      await stepDown(ana, crawlId);
      const after = await written(crawlId, ana, bor, cita);
      await expectError(stepDown(bor, crawlId), 409, 'only_admin');
      await expect(stepDown(ana, crawlId)).resolves.toEqual({});
      expect(await written(crawlId, ana, bor, cita)).toEqual(after);
    });

    it('someone who is not in the crawl gets 404, and an ended crawl comes before the rest', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      const stranger = await signedIn();
      await expectError(stepDown(stranger, crawlId), 404, 'crawl_not_found');
      await expectError(stepDown(ana, newId()), 404, 'crawl_not_found');
      await server.removeMember(ana.token, crawlId, cita.personId);
      await expectError(stepDown(cita, crawlId), 404, 'crawl_not_found');

      await server.endCrawl(ana.token, crawlId);
      // For the only admin and for a plain member alike.
      await expectError(stepDown(ana, crawlId), 409, 'crawl_ended');
      await expectError(stepDown(bor, crawlId), 409, 'crawl_ended');
      await expectError(stepDown(stranger, crawlId), 404, 'crawl_not_found');
    });

    it('a step down whose answer is lost was made all the same, and sent again is done', async () => {
      const { ana, bor, crawlId } = await crew();
      await makeAdmin(ana, crawlId, bor.personId);
      server.failNext('stepDown', new ApiUnreachableError('lost'), { afterApplying: true });
      await expect(stepDown(ana, crawlId)).rejects.toThrow(ApiUnreachableError);
      expect(roleOf(crawlId, ana)).toBe(false);
      await expect(stepDown(ana, crawlId)).resolves.toEqual({});
    });
  });

  describe('from elsewhere, by the script', () => {
    it('a member is made an admin and steps down, as the calls do it', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      const before = await written(crawlId, ana, bor, cita);

      server.memberMadeAdmin(crawlId, bor.personId);
      server.memberSteppedDown(crawlId, ana.personId);

      expect((await crawlFeed(cita, crawlId, before[0])).changes).toEqual([
        {
          seq: before[0]! + 1,
          kind: 'member',
          id: bor.personId,
          record: {
            crawlId,
            personId: bor.personId,
            name: 'Bor',
            isAdmin: true,
            joinedAt: at(MINUTE),
          },
        },
        {
          seq: before[0]! + 2,
          kind: 'member',
          id: ana.personId,
          record: { crawlId, personId: ana.personId, name: 'Ana', isAdmin: false, joinedAt: at(0) },
        },
      ]);
      expect((await written(crawlId, ana, bor, cita)).slice(1)).toEqual(before.slice(1));
      // The server goes by it: Bor is the only admin now.
      await expectError(stepDown(bor, crawlId), 409, 'only_admin');
      await expectError(makeAdmin(ana, crawlId, cita.personId), 403, 'not_admin');
    });

    it('for someone with no device too', async () => {
      const { crawlId, personId: ana } = server.crawlOf('Ana');
      const { requestId, personId: bor } = server.someoneAsks(crawlId, 'Bor');
      server.answerRequest(requestId, 'let-in');
      server.memberMadeAdmin(crawlId, bor);
      server.memberSteppedDown(crawlId, ana);
      expect([...server.members.get(crawlId)!].map(([id, { isAdmin }]) => [id, isAdmin])).toEqual([
        [ana, false],
        [bor, true],
      ]);
    });

    it('refuses what the calls would not do', async () => {
      const { ana, bor, crawlId } = await crew();
      expect(() => server.memberMadeAdmin(crawlId, ana.personId)).toThrow('admin already');
      expect(() => server.memberMadeAdmin(crawlId, newId())).toThrow('no person');
      expect(() => server.memberMadeAdmin(newId(), bor.personId)).toThrow('no person');
      expect(() => server.memberSteppedDown(crawlId, bor.personId)).toThrow('no admin');
      expect(() => server.memberSteppedDown(crawlId, ana.personId)).toThrow('only admin');
      expect(() => server.memberSteppedDown(crawlId, newId())).toThrow('no person');
      await server.endCrawl(ana.token, crawlId);
      expect(() => server.memberMadeAdmin(crawlId, bor.personId)).toThrow('that is on');
      expect(() => server.memberSteppedDown(crawlId, ana.personId)).toThrow('that is on');
    });
  });
});

describe('who gets a request to join, and what a crawl keeps of a person', () => {
  const ask = (device: SignedIn, code: string, requestId = newId()) =>
    server.askToJoin(device.token, { requestId, code });
  const myChanges = async (device: SignedIn, after: number) =>
    (await pull(device, after)).person.changes;
  const since = async (device: SignedIn, crawlId: string, after: number) =>
    (await crawlFeed(device, crawlId, after)).changes;
  const end = async (device: SignedIn, crawlId: string) =>
    (await crawlFeed(device, crawlId)).position;
  const record = (requestId: string, name: string, removedEarlier = false) => ({
    kind: 'join-request',
    id: requestId,
    record: { name, removedEarlier },
  });
  const gone = (requestId: string) => ({ kind: 'join-request', id: requestId, gone: true });
  // The requests a device holds after it read the crawl's feed from its start, by name.
  async function requestsRead(device: SignedIn, crawlId: string) {
    const held = new Map<string, string>();
    for (const change of await since(device, crawlId, 0)) {
      if (!('kind' in change) || change.kind !== 'join-request') continue;
      if ('record' in change) held.set(change.id, change.record.name);
      else held.delete(change.id);
    }
    return [...held.values()];
  }

  describe('a request is only for whoever may answer it', () => {
    it('only admins let in: an admin gets the record, a plain member its number alone', async () => {
      const { ana, bor, crawlId } = await crew();
      const before = await end(ana, crawlId);
      const dora = server.someoneAsks(crawlId, 'Dora');
      expect(await since(ana, crawlId, before)).toMatchObject([
        { seq: before + 1, ...record(dora.requestId, 'Dora') },
      ]);
      expect(await since(bor, crawlId, before)).toEqual([{ seq: before + 1, skipped: true }]);
      // The numbers have no gap, and the position is the same for both.
      expect(await end(bor, crawlId)).toBe(before + 1);
      expect(await requestsRead(bor, crawlId)).toEqual([]);
    });

    it('a request that no longer waits is in nobody’s answer, and its gone in everyone’s', async () => {
      const { ana, bor, crawlId } = await crew();
      const before = await end(ana, crawlId);
      const dora = server.someoneAsks(crawlId, 'Dora');
      server.answerRequest(dora.requestId, 'decline');
      for (const device of [ana, bor]) {
        expect(await since(device, crawlId, before)).toEqual([
          { seq: before + 1, skipped: true },
          { seq: before + 2, ...gone(dora.requestId) },
        ]);
      }
    });

    it('any member lets in: a plain member gets it, but never that of someone removed earlier', async () => {
      const { ana, bor, crawlId } = await crew();
      server.settingsChange(crawlId, { letsIn: 'members' });
      server.someoneAsks(crawlId, 'Dora');
      server.someoneAsks(crawlId, 'Edo', { removedEarlier: true });
      expect(await requestsRead(bor, crawlId)).toEqual(['Dora']);
      expect(await requestsRead(ana, crawlId)).toEqual(['Dora', 'Edo']);
    });

    it('nobody gets one once the crawl has ended, and someone who left gets none', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      server.settingsChange(crawlId, { letsIn: 'members' });
      server.someoneAsks(crawlId, 'Dora');
      await server.leaveCrawl(bor.token, crawlId);
      expect(await requestsRead(bor, crawlId)).toEqual([]);
      expect(await requestsRead(cita, crawlId)).toEqual(['Dora']);
      await server.endCrawl(ana.token, crawlId);
      for (const device of [ana, bor, cita]) {
        expect(await requestsRead(device, crawlId)).toEqual([]);
      }
    });

    it('made an admin: the waiting requests are written again, in the order they were asked', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      const dora = server.someoneAsks(crawlId, 'Dora');
      moveClock(MINUTE);
      const edo = server.someoneAsks(crawlId, 'Edo');
      const before = await end(ana, crawlId);
      await server.makeAdmin(ana.token, crawlId, bor.personId);
      const written = [
        { kind: 'member', id: bor.personId, record: { isAdmin: true } },
        record(dora.requestId, 'Dora'),
        record(edo.requestId, 'Edo'),
      ];
      expect(await since(ana, crawlId, before)).toMatchObject(written);
      // The new admin reads on from where they were, and has them.
      expect(await since(bor, crawlId, before)).toMatchObject(written);
      expect(await since(cita, crawlId, before)).toMatchObject([
        written[0],
        { skipped: true },
        { skipped: true },
      ]);
    });

    it('stepped down: each is gone and written again, and the one who stepped down loses it', async () => {
      const { ana, bor, crawlId } = await crew();
      const dora = server.someoneAsks(crawlId, 'Dora');
      await server.makeAdmin(ana.token, crawlId, bor.personId);
      const before = await end(ana, crawlId);
      await server.stepDown(bor.token, crawlId);
      expect(await since(ana, crawlId, before)).toMatchObject([
        { kind: 'member', id: bor.personId, record: { isAdmin: false } },
        gone(dora.requestId),
        record(dora.requestId, 'Dora'),
      ]);
      expect(await since(bor, crawlId, before)).toMatchObject([
        { kind: 'member' },
        gone(dora.requestId),
        { skipped: true },
      ]);
    });

    it('who lets people in changes: the members get the requests, and lose them again', async () => {
      const { ana, bor, crawlId } = await crew();
      const dora = server.someoneAsks(crawlId, 'Dora');
      moveClock(MINUTE);
      const edo = server.someoneAsks(crawlId, 'Edo', { removedEarlier: true });
      moveClock(MINUTE);
      const fani = server.someoneAsks(crawlId, 'Fani');
      let before = await end(ana, crawlId);
      await server.changeCrawlSettings(ana.token, crawlId, { letsIn: 'members' });
      // Not Edo's: an admin answers him before and after.
      const given = [
        { kind: 'crawl-details', record: { letsIn: 'members' } },
        record(dora.requestId, 'Dora'),
        record(fani.requestId, 'Fani'),
      ];
      expect(await since(ana, crawlId, before)).toMatchObject(given);
      expect(await since(bor, crawlId, before)).toMatchObject(given);

      before = await end(ana, crawlId);
      await server.changeCrawlSettings(ana.token, crawlId, { letsIn: 'admins' });
      expect(await since(ana, crawlId, before)).toMatchObject([
        { kind: 'crawl-details', record: { letsIn: 'admins' } },
        gone(dora.requestId),
        record(dora.requestId, 'Dora'),
        gone(fani.requestId),
        record(fani.requestId, 'Fani'),
      ]);
      expect(await since(bor, crawlId, before)).toMatchObject([
        { kind: 'crawl-details' },
        gone(dora.requestId),
        { skipped: true },
        gone(fani.requestId),
        { skipped: true },
      ]);
      expect(await requestsRead(bor, crawlId)).toEqual([]);
      expect((await requestsRead(ana, crawlId)).sort()).toEqual(['Dora', 'Edo', 'Fani']);
      expect(server.requests.has(edo.requestId)).toBe(true);
    });

    it('a plain member leaves: what they could answer is gone within what they read', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      server.settingsChange(crawlId, { letsIn: 'members' });
      const dora = server.someoneAsks(crawlId, 'Dora');
      server.someoneAsks(crawlId, 'Edo', { removedEarlier: true });
      const before = await end(ana, crawlId);
      await server.leaveCrawl(bor.token, crawlId);
      expect(await since(cita, crawlId, before)).toMatchObject([
        { kind: 'member', id: bor.personId, gone: true },
        gone(dora.requestId),
        record(dora.requestId, 'Dora'),
      ]);
      // The leaver reads up to there: the gone, and the number of the record.
      expect(await since(bor, crawlId, before)).toMatchObject([
        { kind: 'member', id: bor.personId, gone: true },
        gone(dora.requestId),
        { skipped: true },
      ]);
      expect(server.pastMembers.get(crawlId)!.get(bor.personId)!.feedSeqAt).toBe(before + 3);
    });

    it('the last admin leaves: every request is gone, then the role passes on, and the new admin gets them', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      const dora = server.someoneAsks(crawlId, 'Dora');
      const before = await end(ana, crawlId);
      await server.leaveCrawl(ana.token, crawlId);
      const after = [
        { kind: 'member', id: ana.personId, gone: true },
        gone(dora.requestId),
        record(dora.requestId, 'Dora'),
        { kind: 'member', id: bor.personId, record: { isAdmin: true } },
        record(dora.requestId, 'Dora'),
      ];
      // Of the request's two records the new admin gets the newest.
      expect(await since(bor, crawlId, before)).toMatchObject([
        after[0],
        after[1],
        { skipped: true },
        after[3],
        after[4],
      ]);
      expect(await since(cita, crawlId, before)).toMatchObject([
        after[0],
        after[1],
        { skipped: true },
        after[3],
        { skipped: true },
      ]);
      // The leaver reads all of that, and no record in it.
      expect(server.pastMembers.get(crawlId)!.get(ana.personId)!.feedSeqAt).toBe(before + 5);
      expect(await since(ana, crawlId, before)).toMatchObject([
        after[0],
        after[1],
        { skipped: true },
        after[3],
        { skipped: true },
      ]);
    });

    it('the last admin deletes their data: the new admin gets the requests', async () => {
      const { ana, bor, crawlId } = await crew();
      const dora = server.someoneAsks(crawlId, 'Dora');
      const before = await end(ana, crawlId);
      await server.deleteMe(ana.token);
      expect(await since(bor, crawlId, before)).toMatchObject([
        { kind: 'member', id: ana.personId, gone: true },
        { kind: 'member', id: bor.personId, record: { isAdmin: true } },
        record(dora.requestId, 'Dora'),
        { kind: 'crawl-details', record: { startedByName: null } },
      ]);
    });

    it('let in where any member lets in: the other requests are written again for them', async () => {
      const { ana, bor, crawlId } = await crew();
      const dora = server.someoneAsks(crawlId, 'Dora');
      moveClock(MINUTE);
      const edo = server.someoneAsks(crawlId, 'Edo');
      let before = await end(ana, crawlId);
      // Only admins: nothing is written again.
      server.answerRequest(dora.requestId, 'let-in');
      expect(await since(ana, crawlId, before)).toMatchObject([
        { kind: 'member', id: dora.personId },
        gone(dora.requestId),
      ]);
      await server.changeCrawlSettings(ana.token, crawlId, { letsIn: 'members' });
      moveClock(MINUTE);
      const fani = server.someoneAsks(crawlId, 'Fani');
      before = await end(ana, crawlId);
      await server.answerJoinRequest(bor.token, crawlId, fani.requestId, { answer: 'let-in' });
      expect(await since(bor, crawlId, before)).toMatchObject([
        { kind: 'member', id: fani.personId },
        gone(fani.requestId),
        record(edo.requestId, 'Edo'),
      ]);
    });
  });

  describe('only the newest record of a request that waits', () => {
    const asker = async (name: string) => {
      const device = await signedIn();
      await push(device, [setName(name)]);
      moveClock(MINUTE);
      return device;
    };

    it('an older name is sent to nobody', async () => {
      const { ana, crawlId, code } = await crew();
      const dora = await asker('Dora');
      await ask(dora, code);
      await push(dora, [setName('Dorotea')]);
      expect(await requestsRead(ana, crawlId)).toEqual(['Dorotea']);
      expect(JSON.stringify(await since(ana, crawlId, 0))).not.toContain('"Dora"');
    });

    it('asking with the ID of a request that is gone brings nobody its old records', async () => {
      const { ana, bor, crawlId, code } = await crew();
      server.settingsChange(crawlId, { letsIn: 'members' });
      const edo = server.someoneAsks(crawlId, 'Edo', { removedEarlier: true });
      server.requestCancelled(edo.requestId);
      const fran = await asker('Fran');
      await ask(fran, code, edo.requestId);
      for (const device of [ana, bor]) {
        expect(await requestsRead(device, crawlId)).toEqual(['Fran']);
        expect(JSON.stringify(await since(device, crawlId, 0))).not.toContain('"Edo"');
      }
    });
  });

  describe('the look-up of someone who was removed', () => {
    it('is answered as a wrong code, and counted as one, while asking still finds the crawl', async () => {
      const { bor, crawlId, code } = await crew();
      server.memberRemoved(crawlId, bor.personId);
      for (let i = 0; i < 10; i++) {
        await expectError(server.lookUpInvite(bor.token, { code }), 404, 'invite_not_found');
      }
      // Ten misses: the limit does not tell the removed person from a wrong code either.
      await expectError(server.lookUpInvite(bor.token, { code }), 429, 'too_many_tries');
      moveClock(10 * MINUTE);
      bor.token = await signIn(bor);
      await expect(ask(bor, code)).resolves.toMatchObject({
        request: { status: 'waiting', answeredBy: 'admins' },
      });
      // The window has passed: the look-up is a wrong code again.
      await expectError(server.lookUpInvite(bor.token, { code }), 404, 'invite_not_found');
    });

    it('their request says of the crawl what the removal said, not the crawl as it is', async () => {
      const { ana, bor, crawlId, code } = await crew();
      server.settingsChange(crawlId, { name: 'As it was' });
      server.memberRemoved(crawlId, bor.personId);
      server.settingsChange(crawlId, { name: 'Later' });
      await push(ana, [setName('Anamarija')]);
      server.someoneAsks(crawlId, 'Dora');
      const { request } = await ask(bor, code);
      expect(request).toEqual({
        id: request.id,
        crawlId,
        code,
        crawlName: 'As it was',
        crawlStartedAt: server.crawls.get(crawlId)!.startedAt,
        startedByName: null,
        memberCount: 0,
        answeredBy: 'admins',
        status: 'waiting',
        askedAt: request.askedAt,
      });
      // Anyone else gets the crawl as it is.
      const dan = await signedIn();
      await push(dan, [setName('Dan')]);
      expect((await ask(dan, code)).request).toMatchObject({
        crawlName: 'Later',
        startedByName: 'Anamarija',
        memberCount: 2,
      });
    });

    it('an ask of theirs that leaves no request is answered as a wrong code', async () => {
      const { ana, bor, crawlId, code } = await crew();
      server.memberRemoved(crawlId, bor.personId);
      const declined = (await ask(bor, code)).request.id;
      await server.answerJoinRequest(ana.token, crawlId, declined, { answer: 'decline' });
      // Their own declined request, named by its ID, is no answer for them.
      await expectError(
        server.askToJoin(bor.token, { requestId: declined, code }),
        404,
        'invite_not_found',
      );
      // Waiting elsewhere: anyone else is told so, and gets a request of their own by its ID.
      const other = server.crawlOf('Eva');
      const elsewhere = (await ask(bor, other.code)).request.id;
      const dan = await signedIn();
      await push(dan, [setName('Dan')]);
      const dans = (await ask(dan, other.code)).request;
      await expectError(ask(dan, code), 409, 'request_open');
      await expect(server.askToJoin(dan.token, { requestId: dans.id, code })).resolves.toEqual({
        request: dans,
      });
      await expectError(ask(bor, code), 404, 'invite_not_found');
      await expectError(
        server.askToJoin(bor.token, { requestId: elsewhere, code }),
        404,
        'invite_not_found',
      );
      expect(server.requests.get(elsewhere)).toMatchObject({ status: 'waiting' });
      // Asking elsewhere took the declined request away: nothing of theirs is in this crawl.
      expect([...server.requests.values()].filter((one) => one.crawlId === crawlId)).toEqual([]);
    });

    it('every try of theirs is counted, as a wrong code is: asking and cancelling stops at ten', async () => {
      const { bor, crawlId, code } = await crew();
      server.memberRemoved(crawlId, bor.personId);
      for (let i = 0; i < 5; i++) {
        const { request } = await ask(bor, code);
        // A repeat finds the request that waits, and is a try as well.
        await expect(ask(bor, code)).resolves.toEqual({ request });
        await server.cancelJoinRequest(bor.token, request.id);
      }
      await expectError(ask(bor, code), 429, 'too_many_tries');
      await expectError(ask(bor, 'ZZZZZZ'), 429, 'too_many_tries');
      // Someone who was not removed asks and cancels for nothing.
      const dan = await signedIn();
      await push(dan, [setName('Dan')]);
      for (let i = 0; i < 12; i++) {
        await server.cancelJoinRequest(dan.token, (await ask(dan, code)).request.id);
      }
    });

    it('someone who left, and someone let back in, see the crawl like anyone', async () => {
      const { ana, bor, cita, crawlId, code } = await crew();
      await server.leaveCrawl(cita.token, crawlId);
      await expect(server.lookUpInvite(cita.token, { code })).resolves.toMatchObject({
        crawl: { memberCount: 2 },
      });
      server.memberRemoved(crawlId, bor.personId);
      const { request } = await ask(bor, code);
      await server.answerJoinRequest(ana.token, crawlId, request.id, { answer: 'let-in' });
      await expect(server.lookUpInvite(bor.token, { code })).resolves.toBeDefined();
    });
  });

  describe("a request's last record", () => {
    // Dan asks, and then the crawl gets a name, a new starter's name and one member fewer.
    async function asked() {
      const all = await crew();
      const dan = await signedIn();
      await push(dan, [setName('Dan')]);
      const { request } = await ask(dan, all.code);
      await push(all.ana, [setName('Anamarija')]);
      server.settingsChange(all.crawlId, { name: 'Later' });
      await server.leaveCrawl(all.cita.token, all.crawlId);
      const told = (await pull(dan)).person.position;
      return { ...all, dan, request, told };
    }

    it('declined: repeats the card the person holds, for someone who was never removed too', async () => {
      const { ana, dan, crawlId, request, told } = await asked();
      expect(request).toMatchObject({ crawlName: null, startedByName: 'Ana', memberCount: 3 });
      await server.answerJoinRequest(ana.token, crawlId, request.id, { answer: 'decline' });
      expect(await myChanges(dan, told)).toEqual([
        {
          seq: told + 1,
          kind: 'join-request',
          id: request.id,
          record: { ...request, status: 'declined' },
        },
      ]);
    });

    it('ended: repeats it too, with the code', async () => {
      const { ana, dan, crawlId, code, request, told } = await asked();
      await server.endCrawl(ana.token, crawlId);
      expect(await myChanges(dan, told)).toEqual([
        {
          seq: told + 1,
          kind: 'join-request',
          id: request.id,
          record: { ...request, code, status: 'ended' },
        },
      ]);
    });

    it('declined after the starter deleted their data: the card, without the starter’s name', async () => {
      const { ana, bor, dan, crawlId, request, told } = await asked();
      await server.makeAdmin(ana.token, crawlId, bor.personId);
      await server.deleteMe(ana.token);
      await server.answerJoinRequest(bor.token, crawlId, request.id, { answer: 'decline' });
      expect(await myChanges(dan, told)).toEqual([
        {
          seq: told + 1,
          kind: 'join-request',
          id: request.id,
          record: { ...request, startedByName: null, status: 'declined' },
        },
      ]);
    });

    it('waiting, written again when who lets people in changes, and let in: the crawl as it is', async () => {
      const { ana, dan, crawlId, request, told } = await asked();
      await server.changeCrawlSettings(ana.token, crawlId, { letsIn: 'members' });
      const now = { crawlName: 'Later', startedByName: 'Anamarija', memberCount: 2 };
      expect(await myChanges(dan, told)).toMatchObject([
        { record: { ...now, status: 'waiting', answeredBy: 'members' } },
      ]);
      await server.answerJoinRequest(ana.token, crawlId, request.id, { answer: 'let-in' });
      expect((await myChanges(dan, told)).at(-1)).toMatchObject({
        record: { ...now, memberCount: 3, status: 'let-in' },
      });
    });
  });

  describe("the starter's name a crawl keeps", () => {
    const nameKept = (crawlId: string) => server.details.get(crawlId)!.startedByName;
    const lookedUp = async (device: SignedIn, code: string) =>
      (await server.lookUpInvite(device.token, { code })).crawl.startedByName;

    it('follows the starter while they are in the crawl, with no details written for it', async () => {
      const { ana, crawlId, code } = await crew();
      const stranger = await signedIn();
      expect(nameKept(crawlId)).toBe('Ana');
      const before = await end(ana, crawlId);
      await push(ana, [setName('Anamarija')]);
      expect(nameKept(crawlId)).toBe('Anamarija');
      expect(await since(ana, crawlId, before)).toMatchObject([{ kind: 'member' }]);
      expect(await lookedUp(stranger, code)).toBe('Anamarija');
    });

    it('stays as it was once the starter left, for the look-up, the card and the details', async () => {
      const { ana, bor, crawlId, code } = await crew();
      await server.makeAdmin(ana.token, crawlId, bor.personId);
      await server.leaveCrawl(ana.token, crawlId);
      await push(ana, [setName('Anamarija')]);
      expect(nameKept(crawlId)).toBe('Ana');
      const dan = await signedIn();
      await push(dan, [setName('Dan')]);
      expect(await lookedUp(dan, code)).toBe('Ana');
      expect((await ask(dan, code)).request.startedByName).toBe('Ana');
      await server.changeCrawlSettings(bor.token, crawlId, { letsIn: 'members' });
      const details = (await since(bor, crawlId, 0)).filter(
        (change) => 'kind' in change && change.kind === 'crawl-details',
      );
      expect(details.at(-1)).toMatchObject({ record: { letsIn: 'members', startedByName: 'Ana' } });
    });

    it('stays as it was once the starter was removed, and in a crawl that has ended', async () => {
      const { ana, bor, crawlId } = await crew();
      await server.makeAdmin(ana.token, crawlId, bor.personId);
      await server.stepDown(ana.token, crawlId);
      await server.removeMember(bor.token, crawlId, ana.personId);
      await push(ana, [setName('Anamarija')]);
      expect(nameKept(crawlId)).toBe('Ana');

      const other = await withCrawl('Eva');
      await server.endCrawl(other.token, other.crawlId);
      await push(other, [setName('Evelina')]);
      expect(nameKept(other.crawlId)).toBe('Eva');
    });

    it('is set again when the starter is let back in, with a details record when it differs', async () => {
      const { ana, bor, crawlId, code } = await crew();
      await server.makeAdmin(ana.token, crawlId, bor.personId);
      await server.leaveCrawl(ana.token, crawlId);
      // Back with the same name: nothing is written for it.
      let request = (await ask(ana, code)).request;
      let before = await end(bor, crawlId);
      await server.answerJoinRequest(bor.token, crawlId, request.id, { answer: 'let-in' });
      expect(await since(bor, crawlId, before)).toMatchObject([
        { kind: 'member', id: ana.personId },
        gone(request.id),
      ]);
      // Back with another name.
      await server.leaveCrawl(ana.token, crawlId);
      await push(ana, [setName('Anamarija')]);
      request = (await ask(ana, code)).request;
      before = await end(bor, crawlId);
      await server.answerJoinRequest(bor.token, crawlId, request.id, { answer: 'let-in' });
      expect(await since(bor, crawlId, before)).toMatchObject([
        { kind: 'member', id: ana.personId, record: { name: 'Anamarija' } },
        gone(request.id),
        { kind: 'crawl-details', record: { startedByName: 'Anamarija' } },
      ]);
      expect(nameKept(crawlId)).toBe('Anamarija');
    });
  });

  describe("a person's data deleted", () => {
    const named = (changes: unknown, name: string) => JSON.stringify(changes).includes(`"${name}"`);

    it('their name goes from what the feed of a crawl that is kept already holds', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      // Bor has several member records: let in, a new name, made an admin.
      await push(bor, [setName('Boris')]);
      await server.makeAdmin(ana.token, crawlId, bor.personId);
      const held = await since(cita, crawlId, 0);
      expect(named(held, 'Bor')).toBe(true);
      expect(named(held, 'Boris')).toBe(true);

      await server.deleteMe(bor.token);
      const feed = await since(cita, crawlId, 0);
      // The same numbers, and one more change: the member is gone.
      expect(feed.map(({ seq }) => seq)).toEqual([...held.map(({ seq }) => seq), held.length + 1]);
      expect(feed.at(-1)).toEqual({
        seq: held.length + 1,
        kind: 'member',
        id: bor.personId,
        gone: true,
      });
      expect(named(feed, 'Bor')).toBe(false);
      expect(named(feed, 'Boris')).toBe(false);
      const mine = feed.filter(
        (change) => 'kind' in change && change.kind === 'member' && change.id === bor.personId,
      );
      expect(mine).toHaveLength(4);
      for (const change of mine.slice(0, 3))
        expect(change).toMatchObject({ record: { name: null } });
      // Nobody else's record changed.
      expect(named(feed, 'Ana')).toBe(true);
      expect(named(feed, 'Cita')).toBe(true);
      // What was read before is what it was: the feed got other records, the old ones were not changed.
      expect(named(held, 'Boris')).toBe(true);
    });

    it('the starter: the older details lose the name, and they are written again', async () => {
      const { ana, bor, crawlId } = await crew();
      await server.changeCrawlSettings(ana.token, crawlId, { letsIn: 'members' });
      const held = await end(bor, crawlId);
      await server.deleteMe(ana.token);
      const feed = await since(bor, crawlId, 0);
      const details = feed.filter((change) => 'kind' in change && change.kind === 'crawl-details');
      expect(details).toHaveLength(3);
      for (const change of details)
        expect(change).toMatchObject({ record: { startedByName: null } });
      expect(feed.at(-1)).toMatchObject({ seq: held + 3, kind: 'crawl-details' });
      expect(named(feed, 'Ana')).toBe(false);
      expect(server.details.get(crawlId)).toMatchObject({ startedBy: null, startedByName: null });
    });

    it('the starter of an ended crawl: its members are told there too', async () => {
      const { ana, bor, crawlId } = await crew();
      await server.endCrawl(ana.token, crawlId);
      const held = await end(bor, crawlId);
      await server.deleteMe(ana.token);
      expect(await since(bor, crawlId, held)).toMatchObject([
        { kind: 'member', id: ana.personId, gone: true },
        { kind: 'member', id: bor.personId, record: { isAdmin: true } },
        { kind: 'crawl-details', record: { inviteCode: null, startedByName: null } },
      ]);
      expect(named(await since(bor, crawlId, 0), 'Ana')).toBe(false);
    });

    it('the starter and last member of an ended crawl that someone left: the leaver is told', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      await server.leaveCrawl(bor.token, crawlId);
      await server.leaveCrawl(cita.token, crawlId);
      await server.endCrawl(ana.token, crawlId);
      const held = await end(bor, crawlId);
      await server.deleteMe(ana.token);
      expect(await since(bor, crawlId, held)).toMatchObject([
        { kind: 'member', id: ana.personId, gone: true },
        { kind: 'crawl-details', record: { inviteCode: null, startedByName: null } },
      ]);
      expect(named(await since(bor, crawlId, 0), 'Ana')).toBe(false);
    });

    it('a starter who had left: the crawl they are no longer in is told too', async () => {
      const { ana, bor, crawlId } = await crew();
      await server.makeAdmin(ana.token, crawlId, bor.personId);
      await server.leaveCrawl(ana.token, crawlId);
      const held = await end(bor, crawlId);
      await server.deleteMe(ana.token);
      expect(await since(bor, crawlId, held)).toMatchObject([
        { kind: 'crawl-details', record: { startedByName: null } },
      ]);
      expect(named(await since(bor, crawlId, 0), 'Ana')).toBe(false);
    });

    it('someone who only asked: their waiting request goes from the crawl, and nothing names them', async () => {
      const { ana, crawlId, code } = await crew();
      const dan = await signedIn();
      await push(dan, [setName('Dan')]);
      // One declined, one that waits: the waiting one is an admin's to have until he goes.
      const first = (await ask(dan, code)).request;
      await server.answerJoinRequest(ana.token, crawlId, first.id, { answer: 'decline' });
      const second = (await ask(dan, code)).request;
      expect(await requestsRead(ana, crawlId)).toEqual(['Dan']);
      const held = await end(ana, crawlId);
      await server.deleteMe(dan.token);
      expect(await since(ana, crawlId, held)).toEqual([
        { seq: held + 1, kind: 'join-request', id: second.id, gone: true },
      ]);
      expect(await requestsRead(ana, crawlId)).toEqual([]);
    });
  });
});

describe('checking in', () => {
  const SECOND = 1000;
  const since = async (device: SignedIn, crawlId: string, after: number) =>
    (await crawlFeed(device, crawlId, after)).changes;
  const end = async (device: SignedIn, crawlId: string) =>
    (await crawlFeed(device, crawlId)).position;
  const aPlace = (name = 'Pri Mraku', extra: object = {}) => ({
    id: newId(),
    name,
    lat: 46.05,
    lng: 14.5,
    accuracyM: 12,
    ...extra,
  });
  const checkIn = (
    crawlId: string,
    place: object = aPlace(),
    extra: object = {},
  ): ActionEnvelope & { checkInId: string } => ({
    id: newId(),
    type: 'check-in',
    happenedAt: nowIso(),
    crawlId,
    checkInId: newId(),
    place,
    after: null,
    ...extra,
  });
  const placeRecord = (crawlId: string, { id, name, lat, lng }: ReturnType<typeof aPlace>) => ({
    id,
    crawlId,
    name,
    lat,
    lng,
    source: 'user',
    sourceId: null,
    sameAs: null,
    sameAsCheckInId: null,
  });
  // A place as the script takes it.
  const scriptPlace = (name = 'Pri Mraku') => ({ id: newId(), name, lat: 46.05, lng: 14.5 });

  describe('a member', () => {
    it("a new place: the crawl's feed gets the place and then the check-in, and no person's feed anything", async () => {
      const { ana, bor, crawlId } = await crew();
      const before = await end(ana, crawlId);
      const mine = (await pull(bor)).person.position;
      const place = aPlace('  Pri Mraku ');
      const action = checkIn(crawlId, place);
      expect(await push(bor, [action])).toEqual([accepted(action)]);
      const record = placeRecord(crawlId, { ...place, name: 'Pri Mraku' });
      expect(await since(ana, crawlId, before)).toEqual([
        { seq: before + 1, kind: 'place', id: place.id, record },
        {
          seq: before + 2,
          kind: 'check-in',
          id: action.checkInId,
          record: {
            id: action.checkInId,
            crawlId,
            placeId: place.id,
            personId: bor.personId,
            name: 'Bor',
            happenedAt: at(3 * MINUTE),
          },
        },
      ]);
      // The accuracy is in no record.
      expect(JSON.stringify(await since(ana, crawlId, before))).not.toContain('accuracy');
      expect((await pull(bor)).person.position).toBe(mine);
      expect(JSON.stringify((await pull(ana)).person.changes)).not.toContain('check-in');
      expect(server.placesOf(crawlId)).toEqual([
        { id: place.id, name: 'Pri Mraku', lat: 46.05, lng: 14.5 },
      ]);
      expect(server.checkInsOf(crawlId)).toEqual([
        {
          id: action.checkInId,
          placeId: place.id,
          personId: bor.personId,
          name: 'Bor',
          happenedAt: at(3 * MINUTE),
        },
      ]);
    });

    it('a place the crawl has: only the check-in is written, and the copy that was sent is ignored', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      const place = aPlace();
      await push(bor, [checkIn(crawlId, place)]);
      const before = await end(ana, crawlId);
      const copy = { ...place, name: 'Another name', lat: 1, lng: 2, accuracyM: 500 };
      const action = checkIn(crawlId, copy);
      expect(await push(cita, [action])).toEqual([accepted(action)]);
      expect(await since(ana, crawlId, before)).toMatchObject([
        {
          seq: before + 1,
          kind: 'check-in',
          id: action.checkInId,
          record: { placeId: place.id, personId: cita.personId, name: 'Cita' },
        },
      ]);
      expect(server.placesOf(crawlId)).toEqual([
        { id: place.id, name: 'Pri Mraku', lat: 46.05, lng: 14.5 },
      ]);
      // A second check-in by one person at one place is a fact too.
      const again = checkIn(crawlId, place);
      expect(await push(cita, [again])).toEqual([accepted(again)]);
      expect(server.checkInsOf(crawlId)).toHaveLength(3);
    });

    it('a place with no position, and the name the person has now', async () => {
      const ana = await withCrawl();
      await push(ana, [setName('Anamarija')]);
      const place = aPlace('Somewhere', { lat: null, lng: null, accuracyM: null });
      const action = checkIn(ana.crawlId, place);
      expect(await push(ana, [action])).toEqual([accepted(action)]);
      expect((await since(ana, ana.crawlId, 0)).slice(-2)).toMatchObject([
        { kind: 'place', record: { name: 'Somewhere', lat: null, lng: null } },
        { kind: 'check-in', record: { name: 'Anamarija' } },
      ]);
    });

    it('in a crawl started in the same push', async () => {
      const device = await signedIn();
      const start = startCrawl();
      const crawlId = start.crawlId as string;
      const action = checkIn(crawlId, aPlace(), { dependsOn: [start.id] });
      expect(await push(device, [setName('Ana'), start, action])).toMatchObject([
        { status: 'accepted' },
        accepted(start),
        accepted(action),
      ]);
      expect((await since(device, crawlId, 0)).map((one) => 'kind' in one && one.kind)).toEqual([
        'crawl',
        'member',
        'crawl-details',
        'place',
        'check-in',
      ]);
      // Into a crawl whose start was refused: refused with it.
      const other = await signedIn();
      const refusedStart = startCrawl(crawlId);
      const late = checkIn(crawlId, aPlace(), { dependsOn: [refusedStart.id] });
      expect(await push(other, [refusedStart, late])).toEqual([
        refused(refusedStart, 'invalid_action'),
        refused(late, 'depends_on_refused'),
      ]);
    });

    it('the same action again is answered as before and writes nothing twice', async () => {
      const ana = await withCrawl();
      const action = checkIn(ana.crawlId);
      expect(await push(ana, [action])).toEqual([accepted(action)]);
      const before = await end(ana, ana.crawlId);
      expect(await push(ana, [action])).toEqual([accepted(action)]);
      expect(await end(ana, ana.crawlId)).toBe(before);
      expect(server.checkInsOf(ana.crawlId)).toHaveLength(1);
    });

    it('a crawl ID typed in capitals is the same crawl, written as the crawl has it', async () => {
      const ana = await withCrawl();
      const action = checkIn(ana.crawlId.toUpperCase());
      expect(await push(ana, [action])).toEqual([accepted(action)]);
      expect((await since(ana, ana.crawlId, 0)).at(-1)).toMatchObject({
        kind: 'check-in',
        record: { crawlId: ana.crawlId },
      });
    });
  });

  describe('the refusals', () => {
    it('not in the crawl: a stranger, someone who waits, a crawl nobody has, and an ended crawl says no more', async () => {
      const { ana, crawlId, code } = await crew();
      const stranger = await signedIn();
      await push(stranger, [setName('Dan')]);
      const before = await end(ana, crawlId);
      const first = checkIn(crawlId);
      const nowhere = checkIn(newId());
      expect(await push(stranger, [first, nowhere])).toEqual([
        refused(first, 'not_in_crawl'),
        refused(nowhere, 'not_in_crawl'),
      ]);
      await server.askToJoin(stranger.token, { requestId: newId(), code });
      const waiting = checkIn(crawlId);
      expect(await push(stranger, [waiting])).toEqual([refused(waiting, 'not_in_crawl')]);
      // The same answer once the crawl has ended: nothing of the crawl is looked at before it.
      await server.endCrawl(ana.token, crawlId);
      moveClock(MINUTE);
      const late = checkIn(crawlId);
      expect(await push(stranger, [late])).toEqual([refused(late, 'not_in_crawl')]);
      expect(server.checkInsOf(crawlId)).toEqual([]);
      expect(server.placesOf(crawlId)).toEqual([]);
      expect(
        (await since(ana, crawlId, before)).some((one) => 'kind' in one && one.kind === 'place'),
      ).toBe(false);
    });

    it('someone who was removed: refused whenever it was made, and whatever the crawl is', async () => {
      const { ana, bor, crawlId } = await crew();
      const place = aPlace();
      const own = checkIn(crawlId, place);
      await push(bor, [own]);
      moveClock(MINUTE);
      server.memberRemoved(crawlId, bor.personId);
      const before = await end(ana, crawlId);
      // Made before the removal, with an ID of their own that is in use, and after the end.
      const earlier = checkIn(crawlId, place, { happenedAt: at(3 * MINUTE + SECOND) });
      const known = checkIn(crawlId, place, { checkInId: own.checkInId });
      expect(await push(bor, [earlier, known])).toEqual([
        refused(earlier, 'not_in_crawl'),
        refused(known, 'not_in_crawl'),
      ]);
      await server.endCrawl(ana.token, crawlId);
      moveClock(MINUTE);
      const late = checkIn(crawlId, place);
      expect(await push(bor, [late])).toEqual([refused(late, 'not_in_crawl')]);
      expect(server.checkInsOf(crawlId)).toHaveLength(1);
      // They read nothing of it, and the crew got nothing from them.
      expect((await pull(bor, 0, { crawlId, after: 0 })).crawls).toEqual([
        { crawlId, status: 'unavailable' },
      ]);
      expect(
        (await since(ana, crawlId, before)).some((one) => 'kind' in one && one.kind === 'check-in'),
      ).toBe(false);
    });

    it('what cannot be read: no place, an unknown key, half a position, an accuracy with no position', async () => {
      const ana = await withCrawl();
      const actions = [
        checkIn(ana.crawlId, undefined, { place: undefined }),
        checkIn(ana.crawlId, aPlace(), { extra: 1 }),
        checkIn(ana.crawlId, aPlace('Half', { lng: null })),
        checkIn(ana.crawlId, aPlace('No position', { lat: null, lng: null })),
        checkIn(ana.crawlId, aPlace('   ')),
        checkIn(ana.crawlId, aPlace(), { checkInId: 'not-an-id' }),
        checkIn(ana.crawlId, aPlace(), { after: undefined }),
      ];
      expect(await push(ana, actions)).toEqual(
        actions.map((action) => refused(action, 'invalid_action')),
      );
      expect(server.placesOf(ana.crawlId)).toEqual([]);
    });

    it('a check-in ID that is in use, in this crawl or another, and an undone one too', async () => {
      const ana = await withCrawl();
      const eva = await withCrawl('Eva');
      const place = aPlace();
      const first = checkIn(ana.crawlId, place);
      await push(ana, [first]);
      const before = await end(ana, ana.crawlId);
      const same = checkIn(ana.crawlId, place, { checkInId: first.checkInId });
      expect(await push(ana, [same])).toEqual([refused(same, 'invalid_action')]);
      const capitals = checkIn(ana.crawlId, place, { checkInId: first.checkInId.toUpperCase() });
      expect(await push(ana, [capitals])).toEqual([refused(capitals, 'invalid_action')]);
      // In another crawl, with a place of its own: nothing of it is left behind.
      const elsewhere = checkIn(eva.crawlId, aPlace('Elsewhere'), { checkInId: first.checkInId });
      expect(await push(eva, [elsewhere])).toEqual([refused(elsewhere, 'invalid_action')]);
      expect(server.placesOf(eva.crawlId)).toEqual([]);
      // Undone: the ID stays taken, for good.
      server.checkInUndone(first.checkInId);
      const afterUndo = checkIn(ana.crawlId, place, { checkInId: first.checkInId });
      expect(await push(ana, [afterUndo])).toEqual([refused(afterUndo, 'invalid_action')]);
      expect(await since(ana, ana.crawlId, before)).toEqual([
        { seq: before + 1, kind: 'check-in', id: first.checkInId, gone: true },
      ]);
    });

    it('a place ID that another crawl has', async () => {
      const ana = await withCrawl();
      const eva = await withCrawl('Eva');
      const place = aPlace();
      await push(ana, [checkIn(ana.crawlId, place)]);
      const before = await end(eva, eva.crawlId);
      const action = checkIn(eva.crawlId, place);
      expect(await push(eva, [action])).toEqual([refused(action, 'invalid_action')]);
      expect(await end(eva, eva.crawlId)).toBe(before);
      expect(server.checkInsOf(eva.crawlId)).toEqual([]);
    });

    it('a scripted refusal is stored like any other', async () => {
      const ana = await withCrawl();
      server.refuseNext('check-in', 'crawl_full');
      const action = checkIn(ana.crawlId);
      expect(await push(ana, [action])).toEqual([refused(action, 'crawl_full')]);
      expect(await push(ana, [action])).toEqual([refused(action, 'crawl_full')]);
      expect(server.checkInsOf(ana.crawlId)).toEqual([]);
    });
  });

  describe('the time', () => {
    const timeOf = (crawlId: string, checkInId: string) =>
      server.checkInsOf(crawlId).find((one) => one.id === checkInId)?.happenedAt;

    it('before the start: set to the start', async () => {
      const ana = await withCrawl();
      moveClock(MINUTE);
      const action = checkIn(ana.crawlId, aPlace(), { happenedAt: at(-MINUTE) });
      expect(await push(ana, [action])).toEqual([accepted(action)]);
      expect(timeOf(ana.crawlId, action.checkInId)).toBe(at(0));
    });

    it('after the end: within the tolerance set to the end, beyond it refused', async () => {
      const ana = await withCrawl();
      moveClock(MINUTE);
      await server.endCrawl(ana.token, ana.crawlId);
      const ended = MINUTE;
      moveClock(5 * MINUTE);
      const before = checkIn(ana.crawlId, aPlace('A'), { happenedAt: at(ended - SECOND) });
      const just = checkIn(ana.crawlId, aPlace('B'), { happenedAt: at(ended + 30 * SECOND) });
      const beyond = checkIn(ana.crawlId, aPlace('C'), {
        happenedAt: at(ended + 30 * SECOND + 1),
      });
      expect(await push(ana, [before, just, beyond])).toEqual([
        accepted(before),
        accepted(just),
        refused(beyond, 'crawl_ended'),
      ]);
      expect(timeOf(ana.crawlId, before.checkInId)).toBe(at(ended - SECOND));
      expect(timeOf(ana.crawlId, just.checkInId)).toBe(at(ended));
      // An ended crawl's feed still grows: everyone gets what arrived late.
      expect((await since(ana, ana.crawlId, 0)).slice(-4)).toMatchObject([
        { kind: 'place' },
        { kind: 'check-in', id: before.checkInId },
        { kind: 'place' },
        { kind: 'check-in', id: just.checkInId },
      ]);
    });

    it('someone who left: before they left as it is, within the tolerance set to the leaving, beyond it not in the crawl', async () => {
      const { bor, crawlId } = await crew();
      await server.leaveCrawl(bor.token, crawlId);
      const left = 3 * MINUTE;
      moveClock(5 * MINUTE);
      const before = checkIn(crawlId, aPlace('A'), { happenedAt: at(left - MINUTE) });
      const just = checkIn(crawlId, aPlace('B'), { happenedAt: at(left + 30 * SECOND) });
      const beyond = checkIn(crawlId, aPlace('C'), { happenedAt: at(left + 30 * SECOND + 1) });
      expect(await push(bor, [before, just, beyond])).toEqual([
        accepted(before),
        accepted(just),
        refused(beyond, 'not_in_crawl'),
      ]);
      expect(timeOf(crawlId, before.checkInId)).toBe(at(left - MINUTE));
      expect(timeOf(crawlId, just.checkInId)).toBe(at(left));
    });

    it('someone who left is never told that the crawl ended', async () => {
      const { ana, bor, crawlId } = await crew();
      await server.leaveCrawl(bor.token, crawlId);
      moveClock(MINUTE);
      await server.endCrawl(ana.token, crawlId);
      moveClock(5 * MINUTE);
      // Made after the leaving and after the end: the leaving answers.
      const late = checkIn(crawlId);
      // Made before the leaving: accepted, though the crawl has ended since.
      const early = checkIn(crawlId, aPlace(), { happenedAt: at(2 * MINUTE + 30 * SECOND) });
      expect(await push(bor, [late, early])).toEqual([
        refused(late, 'not_in_crawl'),
        accepted(early),
      ]);
      expect(timeOf(crawlId, early.checkInId)).toBe(at(2 * MINUTE + 30 * SECOND));
    });

    it("is the server's: a device whose clock is off is put right first", async () => {
      const ana = await withCrawl();
      moveClock(10 * MINUTE);
      // The device is five minutes behind, and made the check-in a minute before it sent it.
      const action = checkIn(ana.crawlId, aPlace(), { happenedAt: at(4 * MINUTE) });
      const { results } = await server.push(ana.token, {
        sentAt: at(5 * MINUTE),
        actions: [action],
      });
      expect(results).toEqual([accepted(action)]);
      expect(timeOf(ana.crawlId, action.checkInId)).toBe(at(9 * MINUTE));
    });
  });

  describe('the cap', () => {
    it('counts every check-in the crawl ever took, undone ones too, and comes after the IDs', async () => {
      const ana = await withCrawl();
      const eva = await withCrawl('Eva');
      const { crawlId } = ana;
      const place = scriptPlace();
      const made: string[] = [];
      for (let i = 0; i < CHECK_INS_MAX_PER_CRAWL - 1; i++) {
        made.push(server.someoneChecksIn(crawlId, 'Ana', place));
      }
      server.checkInUndone(made[0]!);
      expect(server.checkInsOf(crawlId)).toHaveLength(CHECK_INS_MAX_PER_CRAWL - 2);
      const last = checkIn(crawlId, { ...place, accuracyM: null });
      const over = checkIn(crawlId, aPlace('One more'));
      expect(await push(ana, [last, over])).toEqual([accepted(last), refused(over, 'crawl_full')]);
      expect(server.placesOf(crawlId)).toHaveLength(1);
      // The IDs are looked at first: a full crawl still says so of an ID in use, an undone one's
      // too, and of a place another crawl has.
      const elsewhere = aPlace('Elsewhere');
      await push(eva, [checkIn(eva.crawlId, elsewhere)]);
      const known = checkIn(crawlId, aPlace(), { checkInId: made[1] });
      const undone = checkIn(crawlId, aPlace(), { checkInId: made[0] });
      const taken = checkIn(crawlId, elsewhere);
      expect(await push(ana, [known, undone, taken])).toEqual([
        refused(known, 'invalid_action'),
        refused(undone, 'invalid_action'),
        refused(taken, 'invalid_action'),
      ]);
      // The script is held to it too. Another crawl is not.
      expect(() => server.someoneChecksIn(crawlId, 'Ana', place)).toThrow('crawl_full');
      const other = checkIn(eva.crawlId, elsewhere);
      expect(await push(eva, [other])).toEqual([accepted(other)]);
    });
  });

  describe('someone who left or was removed', () => {
    it("a leaver's late check-in is accepted, the crew gets it, and they read it only once the crawl has ended", async () => {
      const { ana, bor, crawlId } = await crew();
      const place = aPlace();
      await push(bor, [checkIn(crawlId, place)]);
      moveClock(MINUTE);
      await server.leaveCrawl(bor.token, crawlId);
      const cap = server.pastMembers.get(crawlId)!.get(bor.personId)!.feedSeqAt;
      moveClock(MINUTE);
      const late = checkIn(crawlId, aPlace('Made with no connection'), {
        happenedAt: at(3 * MINUTE + 30 * SECOND),
      });
      const mine = (await pull(bor)).person.position;
      expect(await push(bor, [late])).toEqual([accepted(late)]);
      // The crew has it, beyond the number the leaver reads to.
      expect(await since(ana, crawlId, cap)).toMatchObject([
        { seq: cap + 1, kind: 'place', record: { name: 'Made with no connection' } },
        {
          seq: cap + 2,
          kind: 'check-in',
          id: late.checkInId,
          record: { personId: bor.personId, name: 'Bor', happenedAt: at(3 * MINUTE + 30 * SECOND) },
        },
      ]);
      // The leaver's numbers stay where they were, in both feeds.
      expect((await pull(bor, 0, { crawlId, after: cap })).crawls).toEqual([
        { crawlId, status: 'ok', changes: [], position: cap, more: false },
      ]);
      const all = await since(bor, crawlId, 0);
      expect(all.map(({ seq }) => seq)).toEqual(Array.from({ length: cap }, (_, i) => i + 1));
      expect(JSON.stringify(all)).not.toContain(late.checkInId);
      expect((await pull(bor)).person.position).toBe(mine);
      // What the crew does since is not theirs either.
      server.someoneChecksIn(crawlId, 'Cita', place);
      expect(await end(bor, crawlId)).toBe(cap);
      // The end brings the rest.
      await server.endCrawl(ana.token, crawlId);
      const rest = await since(bor, crawlId, cap);
      expect(rest.slice(0, 3)).toMatchObject([
        { seq: cap + 1, kind: 'place' },
        { seq: cap + 2, kind: 'check-in', id: late.checkInId },
        { seq: cap + 3, kind: 'check-in', record: { name: 'Cita' } },
      ]);
    });

    it('leaving and removal change no check-in: it stays with the name it had', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      const place = aPlace();
      const bors = checkIn(crawlId, place);
      await push(bor, [bors]);
      moveClock(SECOND);
      const citas = checkIn(crawlId, place);
      await push(cita, [citas]);
      const before = await end(ana, crawlId);
      await server.leaveCrawl(bor.token, crawlId);
      server.memberRemoved(crawlId, cita.personId);
      await push(bor, [setName('Boris')]);
      expect(server.checkInsOf(crawlId)).toMatchObject([
        { id: bors.checkInId, personId: bor.personId, name: 'Bor' },
        { id: citas.checkInId, personId: cita.personId, name: 'Cita' },
      ]);
      expect((await since(ana, crawlId, before)).map((one) => 'kind' in one && one.kind)).toEqual([
        'member',
        'member',
      ]);
    });
  });

  describe("a person's data deleted", () => {
    const named = (changes: unknown, text: string) => JSON.stringify(changes).includes(`"${text}"`);
    const checkInsIn = (changes: Awaited<ReturnType<typeof since>>) =>
      changes.filter((one) => 'kind' in one && one.kind === 'check-in');

    it('their check-ins stay as nobody’s: the records the feed holds lose the person, and each that is there is written again', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      const first = aPlace('First');
      const second = aPlace('Second');
      const one = checkIn(crawlId, first);
      await push(bor, [one]);
      moveClock(MINUTE);
      const citas = checkIn(crawlId, first);
      await push(cita, [citas]);
      moveClock(MINUTE);
      const undone = checkIn(crawlId, second);
      const two = checkIn(crawlId, second);
      await push(bor, [undone, two]);
      server.checkInUndone(undone.checkInId);
      const held = await since(cita, crawlId, 0);
      expect(checkInsIn(held).filter((change) => named(change, bor.personId))).toHaveLength(3);

      await server.deleteMe(bor.token);
      const feed = await since(cita, crawlId, 0);
      // The same numbers; then each check-in that is there once more, in the order they
      // happened, and only then the member gone. The undone one is not written again.
      expect(feed.slice(0, held.length).map(({ seq }) => seq)).toEqual(held.map(({ seq }) => seq));
      const nobodys = { personId: null, name: null };
      expect(feed.slice(held.length)).toEqual([
        {
          seq: held.length + 1,
          kind: 'check-in',
          id: one.checkInId,
          record: {
            id: one.checkInId,
            crawlId,
            placeId: first.id,
            ...nobodys,
            happenedAt: at(3 * MINUTE),
          },
        },
        {
          seq: held.length + 2,
          kind: 'check-in',
          id: two.checkInId,
          record: {
            id: two.checkInId,
            crawlId,
            placeId: second.id,
            ...nobodys,
            happenedAt: at(5 * MINUTE),
          },
        },
        { seq: held.length + 3, kind: 'member', id: bor.personId, gone: true },
      ]);
      // No check-in record names them any more, the undone one's older record neither.
      const records = checkInsIn(feed).filter((change) => 'record' in change);
      expect(named(records, bor.personId)).toBe(false);
      expect(named(feed, 'Bor')).toBe(false);
      expect(records.filter((change) => named(change, cita.personId))).toHaveLength(1);
      expect(
        records.filter((change) => 'id' in change && change.id === undone.checkInId),
      ).toMatchObject([{ record: nobodys }]);
      // The places and the stops stay, and Cita's is as it was.
      expect(server.placesOf(crawlId).map(({ name }) => name)).toEqual(['First', 'Second']);
      expect(server.checkInsOf(crawlId)).toEqual([
        { id: one.checkInId, placeId: first.id, ...nobodys, happenedAt: at(3 * MINUTE) },
        {
          id: citas.checkInId,
          placeId: first.id,
          personId: cita.personId,
          name: 'Cita',
          happenedAt: at(4 * MINUTE),
        },
        { id: two.checkInId, placeId: second.id, ...nobodys, happenedAt: at(5 * MINUTE) },
      ]);
      // The undone one's ID stays taken.
      const again = checkIn(crawlId, first, { checkInId: undone.checkInId });
      expect(await push(ana, [again])).toEqual([refused(again, 'invalid_action')]);
    });

    it('someone who had left, and someone who was removed: written again in the crawl they are no longer in, an ended one too', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      const place = aPlace();
      const bors = checkIn(crawlId, place);
      const citas = checkIn(crawlId, place);
      await push(bor, [bors]);
      await push(cita, [citas]);
      await server.leaveCrawl(bor.token, crawlId);
      server.memberRemoved(crawlId, cita.personId);
      let before = await end(ana, crawlId);
      await server.deleteMe(bor.token);
      expect(await since(ana, crawlId, before)).toMatchObject([
        { kind: 'check-in', id: bors.checkInId, record: { personId: null, name: null } },
      ]);
      await server.endCrawl(ana.token, crawlId);
      before = await end(ana, crawlId);
      await server.deleteMe(cita.token);
      expect(await since(ana, crawlId, before)).toMatchObject([
        { kind: 'check-in', id: citas.checkInId, record: { personId: null, name: null } },
      ]);
      const feed = await since(ana, crawlId, 0);
      expect(named(feed, 'Bor')).toBe(false);
      expect(named(feed, 'Cita')).toBe(false);
    });

    it('what is written again is beyond what another leaver reads, until the end', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      const bors = checkIn(crawlId);
      await push(bor, [bors]);
      await server.leaveCrawl(cita.token, crawlId);
      const cap = server.pastMembers.get(crawlId)!.get(cita.personId)!.feedSeqAt;
      await server.deleteMe(bor.token);
      // Within what they read, the record is nobody's; the numbers did not move.
      expect(await end(cita, crawlId)).toBe(cap);
      expect(named(await since(cita, crawlId, 0), 'Bor')).toBe(false);
      await server.endCrawl(ana.token, crawlId);
      expect((await since(cita, crawlId, cap)).slice(0, 2)).toMatchObject([
        { seq: cap + 1, kind: 'check-in', id: bors.checkInId, record: { name: null } },
        { seq: cap + 2, kind: 'member', id: bor.personId, gone: true },
      ]);
    });

    it('a crawl that goes with its last member takes its places and check-ins with it', async () => {
      const ana = await withCrawl();
      const place = aPlace();
      const action = checkIn(ana.crawlId, place);
      await push(ana, [action]);
      await server.deleteMe(ana.token);
      expect(server.crawls.has(ana.crawlId)).toBe(false);
      expect(server.checkInsOf(ana.crawlId)).toEqual([]);
      expect(server.placesOf(ana.crawlId)).toEqual([]);
      // Their IDs are free again, as after the real cascade.
      const eva = await withCrawl('Eva');
      const again = checkIn(eva.crawlId, place, { checkInId: action.checkInId });
      expect(await push(eva, [again])).toEqual([accepted(again)]);
    });
  });

  describe('the script', () => {
    it('someoneChecksIn: a member with that name checks in, at a new place or one the crawl has', async () => {
      const { ana, bor, crawlId } = await crew();
      const before = await end(ana, crawlId);
      const place = scriptPlace();
      const first = server.someoneChecksIn(crawlId, 'Bor', place);
      moveClock(MINUTE);
      const second = server.someoneChecksIn(crawlId, 'Ana', { ...place, name: 'A copy' });
      const earlier = server.someoneChecksIn(crawlId, 'Bor', place, at(2 * MINUTE + 30 * SECOND));
      expect(await since(ana, crawlId, before)).toEqual([
        {
          seq: before + 1,
          kind: 'place',
          id: place.id,
          record: placeRecord(crawlId, { ...place, accuracyM: 0 }),
        },
        {
          seq: before + 2,
          kind: 'check-in',
          id: first,
          record: {
            id: first,
            crawlId,
            placeId: place.id,
            personId: bor.personId,
            name: 'Bor',
            happenedAt: at(3 * MINUTE),
          },
        },
        {
          seq: before + 3,
          kind: 'check-in',
          id: second,
          record: {
            id: second,
            crawlId,
            placeId: place.id,
            personId: ana.personId,
            name: 'Ana',
            happenedAt: at(4 * MINUTE),
          },
        },
        {
          seq: before + 4,
          kind: 'check-in',
          id: earlier,
          record: {
            id: earlier,
            crawlId,
            placeId: place.id,
            personId: bor.personId,
            name: 'Bor',
            happenedAt: at(2 * MINUTE + 30 * SECOND),
          },
        },
      ]);
      expect(server.placesOf(crawlId)).toEqual([place]);
      // In the order they happened, not the order they came.
      expect(server.checkInsOf(crawlId).map(({ id }) => id)).toEqual([earlier, first, second]);
    });

    it('someoneChecksIn: a name nobody in the crawl has is a new plain member with no device', async () => {
      const { ana, crawlId } = await crew();
      const before = await end(ana, crawlId);
      const id = server.someoneChecksIn(crawlId, 'Dora', scriptPlace());
      const feed = await since(ana, crawlId, before);
      expect(feed).toMatchObject([
        { kind: 'member', record: { name: 'Dora', isAdmin: false, joinedAt: at(3 * MINUTE) } },
        { kind: 'place' },
        { kind: 'check-in', id, record: { name: 'Dora' } },
      ]);
      const dora = server.checkInsOf(crawlId)[0]!.personId!;
      expect(server.members.get(crawlId)!.get(dora)).toEqual({
        isAdmin: false,
        joinedAt: at(3 * MINUTE),
      });
      expect(server.persons.get(dora)).toEqual({ name: 'Dora' });
      // The same member the next time.
      server.someoneChecksIn(crawlId, 'Dora', scriptPlace('Next'));
      expect(server.members.get(crawlId)!.size).toBe(4);
      expect(server.checkInsOf(crawlId).map((one) => one.personId)).toEqual([dora, dora]);
    });

    it('someoneChecksIn keeps the time rules, and throws where the action would be refused', async () => {
      const { ana, crawlId } = await crew();
      const eva = await withCrawl('Eva');
      const place = scriptPlace();
      const early = server.someoneChecksIn(crawlId, 'Ana', place, at(-HOUR));
      const ahead = server.someoneChecksIn(crawlId, 'Ana', place, at(HOUR));
      expect(server.checkInsOf(crawlId)).toMatchObject([
        { id: early, happenedAt: at(0) },
        { id: ahead, happenedAt: at(3 * MINUTE) },
      ]);
      expect(() => server.someoneChecksIn(newId(), 'Ana', place)).toThrow('no crawl');
      expect(() => server.someoneChecksIn(eva.crawlId, 'Eva', place)).toThrow('invalid_action');
      await server.endCrawl(ana.token, crawlId);
      moveClock(MINUTE);
      expect(() => server.someoneChecksIn(crawlId, 'Ana', place)).toThrow('crawl_ended');
      expect(() => server.someoneChecksIn(crawlId, 'Nobody', place)).toThrow('has ended');
      // Made before the end, it arrives after it.
      const late = server.someoneChecksIn(crawlId, 'Ana', place, at(2 * MINUTE));
      expect(server.checkInsOf(crawlId).map(({ id }) => id)).toContain(late);
    });

    it('checkInUndone: gone in the feed and from checkInsOf, once', async () => {
      const ana = await withCrawl();
      const place = scriptPlace();
      const first = server.someoneChecksIn(ana.crawlId, 'Ana', place);
      const second = server.someoneChecksIn(ana.crawlId, 'Ana', place);
      const before = await end(ana, ana.crawlId);
      server.checkInUndone(first);
      expect(await since(ana, ana.crawlId, before)).toEqual([
        { seq: before + 1, kind: 'check-in', id: first, gone: true },
      ]);
      expect(server.checkInsOf(ana.crawlId).map(({ id }) => id)).toEqual([second]);
      // The place stays: a place is never gone.
      expect(server.placesOf(ana.crawlId)).toEqual([place]);
      expect(() => server.checkInUndone(first)).toThrow(first);
      expect(() => server.checkInUndone(newId())).toThrow('no check-in');
    });

    it('venueChanged: the stop moves as the call moves it, and throws where the call would refuse', async () => {
      const ana = await withCrawl();
      const place = scriptPlace();
      const first = server.someoneChecksIn(ana.crawlId, 'Ana', place);
      const before = await end(ana, ana.crawlId);
      const next = { id: newId(), name: 'Pri Zori' };
      server.venueChanged(first, next);
      expect(
        (await since(ana, ana.crawlId, before)).map((one) => 'kind' in one && one.kind),
      ).toEqual(['place', 'check-in']);
      expect(server.placesOf(ana.crawlId)).toEqual([place, { ...place, ...next }]);
      expect(() => server.venueChanged(first, next)).toThrow('nothing-to-do');
      expect(() => server.venueChanged(newId(), next)).toThrow('no check-in');
      await server.endCrawl(ana.token, ana.crawlId);
      expect(() => server.venueChanged(first, place)).toThrow('has ended');
    });
  });

  // The two calls of a check-in that was made, by the real API's rules and in its order.
  describe('undoing a check-in', () => {
    // Bor checks the crew in, and Cita says she is there too.
    async function aStop() {
      const all = await crew();
      const { bor, cita, crawlId } = all;
      const place = aPlace();
      const bors = checkIn(crawlId, place);
      await push(bor, [bors]);
      moveClock(MINUTE);
      const citas = checkIn(crawlId, place);
      await push(cita, [citas]);
      return { ...all, place, bors: bors.checkInId, citas: citas.checkInId };
    }

    it('whoever made it undoes it: gone in the feed once, and the others of the stop stay', async () => {
      const { ana, cita, crawlId, bors, citas } = await aStop();
      const before = await end(ana, crawlId);
      expect(await server.undoCheckIn(cita.token, crawlId, citas)).toEqual({});
      expect(await since(ana, crawlId, before)).toEqual([
        { seq: before + 1, kind: 'check-in', id: citas, gone: true },
      ]);
      expect(server.checkInsOf(crawlId).map(({ id }) => id)).toEqual([bors]);
      // A second undo: it was done.
      await expectError(server.undoCheckIn(cita.token, crawlId, citas), 409, 'check_in_gone');
      expect((await end(ana, crawlId)) - before).toBe(1);
    });

    it("an admin undoes anyone's, in any spelling of the ID; a plain member only their own", async () => {
      const { ana, bor, cita, crawlId, bors, citas } = await aStop();
      await expectError(server.undoCheckIn(cita.token, crawlId, bors), 403, 'not_yours');
      await expectError(server.undoCheckIn(bor.token, crawlId, citas), 403, 'not_yours');
      expect(server.checkInsOf(crawlId)).toHaveLength(2);
      await server.undoCheckIn(ana.token, crawlId, bors.toUpperCase());
      expect(server.checkInsOf(crawlId).map(({ id }) => id)).toEqual([citas]);
    });

    it('the refusals come in the order of the real API', async () => {
      const { ana, bor, cita, crawlId, bors } = await aStop();
      const eva = await withCrawl('Eva');
      const evas = server.someoneChecksIn(eva.crawlId, 'Eva', scriptPlace());
      // No member: before anything of the crawl is looked at, whatever the check-in.
      await expectError(server.undoCheckIn(eva.token, crawlId, bors), 404, 'crawl_not_found');
      await expectError(server.undoCheckIn(eva.token, crawlId, newId()), 404, 'crawl_not_found');
      await expectError(server.undoCheckIn(eva.token, newId(), bors), 404, 'crawl_not_found');
      // Not there: another crawl's, nobody's, no ID at all. One answer, before the right.
      for (const id of [evas, newId(), 'not-an-id']) {
        await expectError(server.undoCheckIn(cita.token, crawlId, id), 409, 'check_in_gone');
      }
      // Someone who left or was removed is no member.
      await server.leaveCrawl(cita.token, crawlId);
      await expectError(server.undoCheckIn(cita.token, crawlId, bors), 404, 'crawl_not_found');
      await server.removeMember(ana.token, crawlId, bor.personId);
      await expectError(server.undoCheckIn(bor.token, crawlId, bors), 404, 'crawl_not_found');
      // Ended: before the check-in is looked at.
      await server.endCrawl(ana.token, crawlId);
      await expectError(server.undoCheckIn(ana.token, crawlId, bors), 409, 'crawl_ended');
      await expectError(server.undoCheckIn(ana.token, crawlId, newId()), 409, 'crawl_ended');
      expect(server.checkInsOf(crawlId)).toHaveLength(2);
    });
  });

  describe('changing a venue', () => {
    const body = (place: ReturnType<typeof aPlace>) => ({ place });

    // Bor moves the crew to the first place and Cita joins him; then Cita moves it to the second.
    async function twoStops() {
      const all = await crew();
      const { bor, cita, crawlId } = all;
      const first = aPlace('First');
      const second = aPlace('Second', { lat: 46.1, lng: 14.6 });
      const bors = checkIn(crawlId, first);
      await push(bor, [bors]);
      moveClock(MINUTE);
      const citasToo = checkIn(crawlId, first);
      await push(cita, [citasToo]);
      moveClock(MINUTE);
      const citas = checkIn(crawlId, second);
      await push(cita, [citas]);
      return {
        ...all,
        first,
        second,
        bors: bors.checkInId,
        citasToo: citasToo.checkInId,
        citas: citas.checkInId,
      };
    }
    const placesOfCheckIns = (crawlId: string) =>
      server.checkInsOf(crawlId).map(({ placeId }) => placeId);

    it('a new place: the place with the position the stop had, then each check-in of the stop again', async () => {
      const { ana, bor, crawlId, first, second, bors, citasToo } = await twoStops();
      const before = await end(ana, crawlId);
      // What is sent as the position is not used. Named by any check-in of the stop.
      const next = aPlace('Renamed', { lat: 1, lng: 2, accuracyM: 3 });
      expect(await server.changeVenue(bor.token, crawlId, citasToo, body(next))).toEqual({});
      expect(await since(ana, crawlId, before)).toMatchObject([
        {
          seq: before + 1,
          kind: 'place',
          id: next.id,
          record: placeRecord(crawlId, { ...next, lat: first.lat, lng: first.lng }),
        },
        { seq: before + 2, kind: 'check-in', id: bors, record: { placeId: next.id, name: 'Bor' } },
        { seq: before + 3, kind: 'check-in', id: citasToo, record: { placeId: next.id } },
      ]);
      expect(placesOfCheckIns(crawlId)).toEqual([next.id, next.id, second.id]);
      // The place the stop left stays.
      expect(server.placesOf(crawlId).map(({ name }) => name)).toEqual([
        'First',
        'Second',
        'Renamed',
      ]);
    });

    it('a place the crawl has: by its ID, the copy ignored; the place of the stop next to it makes one stop', async () => {
      const { ana, crawlId, first, second, citas } = await twoStops();
      const before = await end(ana, crawlId);
      await server.changeVenue(ana.token, crawlId, citas, body({ ...first, name: 'A copy' }));
      expect(await since(ana, crawlId, before)).toMatchObject([
        { seq: before + 1, kind: 'check-in', id: citas, record: { placeId: first.id } },
      ]);
      expect(placesOfCheckIns(crawlId)).toEqual([first.id, first.id, first.id]);
      expect(server.placesOf(crawlId).map(({ name }) => name)).toEqual(['First', 'Second']);
      // The place it has: nothing is written.
      const after = await end(ana, crawlId);
      await server.changeVenue(ana.token, crawlId, citas, body(first));
      expect(await end(ana, crawlId)).toBe(after);
      expect(second.id).not.toBe(first.id);
    });

    it('who may: whoever made the first check-in of the stop as it is now, or an admin', async () => {
      const { ana, bor, cita, crawlId, bors, citasToo, citas } = await twoStops();
      // Cita is in the first stop, and did not make it.
      await expectError(
        server.changeVenue(cita.token, crawlId, citasToo, body(aPlace('Mine'))),
        403,
        'not_yours',
      );
      await expectError(
        server.changeVenue(bor.token, crawlId, citas, body(aPlace('Mine'))),
        403,
        'not_yours',
      );
      // The first is undone: the stop goes on with Cita's, and the right with it.
      await server.undoCheckIn(ana.token, crawlId, bors);
      const hers = aPlace('Hers');
      await server.changeVenue(cita.token, crawlId, citasToo, body(hers));
      expect(placesOfCheckIns(crawlId)[0]).toBe(hers.id);
    });

    it('the refusals come in the order of the real API', async () => {
      const { ana, bor, cita, crawlId, first, bors, citas } = await twoStops();
      const eva = await withCrawl('Eva');
      const evasPlace = scriptPlace('Elsewhere');
      const evas = server.someoneChecksIn(eva.crawlId, 'Eva', evasPlace);
      const taken = aPlace('Taken', { id: evasPlace.id });
      // The body's shape, for everyone.
      await expectError(
        server.changeVenue(eva.token, crawlId, bors, { place: { ...first, extra: 1 } } as never),
        400,
        'invalid_request',
      );
      // No member: before anything of the crawl is looked at.
      await expectError(
        server.changeVenue(eva.token, crawlId, bors, body(taken)),
        404,
        'crawl_not_found',
      );
      // Not there, before the right: another crawl's, an undone one, no ID at all.
      await server.undoCheckIn(cita.token, crawlId, citas);
      for (const id of [evas, citas, newId(), 'not-an-id']) {
        await expectError(
          server.changeVenue(cita.token, crawlId, id, body(taken)),
          409,
          'check_in_gone',
        );
      }
      // The right, before the place.
      await expectError(
        server.changeVenue(cita.token, crawlId, bors, body(taken)),
        403,
        'not_yours',
      );
      // A place of another crawl, with room left.
      await expectError(
        server.changeVenue(bor.token, crawlId, bors, body(taken)),
        409,
        'place_taken',
      );
      // The bound: a stop of two check-ins and a new place is three records.
      server.setVenueChangeRecords(crawlId, VENUE_CHANGE_RECORDS_MAX_PER_CRAWL - 2);
      const before = await end(ana, crawlId);
      await expectError(
        server.changeVenue(bor.token, crawlId, bors, body(aPlace('Too many'))),
        409,
        'too_many_changes',
      );
      // At the bound a place of another crawl is answered the same.
      await expectError(
        server.changeVenue(bor.token, crawlId, bors, body(taken)),
        409,
        'too_many_changes',
      );
      // Nothing to do comes before the bound.
      await server.changeVenue(bor.token, crawlId, bors, body(first));
      expect(await end(ana, crawlId)).toBe(before);
      expect(server.placesOf(crawlId).map(({ name }) => name)).toEqual(['First', 'Second']);
      // Ended: before the check-in is looked at.
      await server.endCrawl(ana.token, crawlId);
      await expectError(
        server.changeVenue(ana.token, crawlId, bors, body(first)),
        409,
        'crawl_ended',
      );
    });

    it('counts every record a change writes, one for each check-in moved and one for a new place, and nothing for a change that is not made', async () => {
      const { ana, bor, crawlId, first, second, bors, citas } = await twoStops();
      const eva = await withCrawl('Eva');
      const evasPlace = scriptPlace('Elsewhere');
      server.someoneChecksIn(eva.crawlId, 'Eva', evasPlace);
      const room = 10;
      server.setVenueChangeRecords(crawlId, VENUE_CHANGE_RECORDS_MAX_PER_CRAWL - room);
      const before = await end(ana, crawlId);
      const written = async () => (await end(ana, crawlId)) - before;
      const change = (checkInId: string, place: ReturnType<typeof aPlace>) =>
        server.changeVenue(ana.token, crawlId, checkInId, body(place));

      // One check-in to a new place: two records.
      const third = aPlace('Third');
      await change(citas, third);
      expect(await written()).toBe(2);
      // Two check-ins to a new place: three.
      const fourth = aPlace('Fourth');
      await change(bors, fourth);
      expect(await written()).toBe(5);
      // One check-in to a place the crawl has: one.
      await change(citas, first);
      expect(await written()).toBe(6);
      // Changes that are not made write nothing and count nothing: the place the stop is at,
      // a place of another crawl, and a call that is refused.
      await change(citas, first);
      await expectError(change(citas, aPlace('Taken', { id: evasPlace.id })), 409, 'place_taken');
      await expectError(
        server.changeVenue(bor.token, crawlId, citas, body(aPlace('Not his'))),
        403,
        'not_yours',
      );
      expect(await written()).toBe(6);
      // The script's change counts as the call's: two check-ins to a new place, three.
      server.venueChanged(bors, { id: newId(), name: 'Fifth' });
      expect(await written()).toBe(9);

      // One record is left. A new place for one check-in would be two: refused, and not counted.
      await expectError(change(citas, aPlace('Sixth')), 409, 'too_many_changes');
      expect(await written()).toBe(9);
      // A place the crawl has is one, and fits exactly.
      await change(citas, second);
      expect(await written()).toBe(room);
      // The bound is reached: the smallest change there is, one record, is refused from now on.
      await expectError(change(citas, third), 409, 'too_many_changes');
      await expectError(change(bors, first), 409, 'too_many_changes');
      expect(() => server.venueChanged(citas, third)).toThrow('too-many-changes');
      expect(await written()).toBe(room);
      expect(server.placesOf(crawlId).map(({ name }) => name)).toEqual([
        'First',
        'Second',
        'Third',
        'Fourth',
        'Fifth',
      ]);
    });

    it('moves the check-ins of that stop alone: a later stop at the same place stays where it is', async () => {
      const { ana, bor, cita, crawlId, first, second, bors, citasToo, citas } = await twoStops();
      // The crew comes back to the first place: there, elsewhere and back is three stops.
      moveClock(MINUTE);
      const back = checkIn(crawlId, first);
      await push(bor, [back]);
      const before = await end(ana, crawlId);
      const next = aPlace('Renamed');
      await server.changeVenue(ana.token, crawlId, bors, body(next));
      expect(await since(ana, crawlId, before)).toMatchObject([
        { kind: 'place', id: next.id },
        { kind: 'check-in', id: bors, record: { placeId: next.id } },
        { kind: 'check-in', id: citasToo, record: { placeId: next.id } },
      ]);
      expect(placesOfCheckIns(crawlId)).toEqual([next.id, next.id, second.id, first.id]);
      expect(server.checkInsOf(crawlId).map(({ id }) => id)).toEqual([
        bors,
        citasToo,
        citas,
        back.checkInId,
      ]);
      // Every check-in keeps its person, its name and its time.
      expect(server.checkInsOf(crawlId)[1]).toMatchObject({
        personId: cita.personId,
        name: 'Cita',
        happenedAt: at(4 * MINUTE),
      });
    });

    it('writes the check-ins it moves in their order: by time, and by ID for the same time', async () => {
      const { ana, bor, cita, crawlId } = await crew();
      const place = aPlace();
      // Three at one moment, sent in another order than their IDs'.
      const [low, middle, high] = [newId(), newId(), newId()].sort();
      await push(cita, [checkIn(crawlId, place, { checkInId: high })]);
      await push(bor, [checkIn(crawlId, place, { checkInId: low })]);
      await push(ana, [checkIn(crawlId, place, { checkInId: middle })]);
      moveClock(MINUTE);
      const last = checkIn(crawlId, place);
      await push(bor, [last]);
      const before = await end(ana, crawlId);
      await server.changeVenue(ana.token, crawlId, high!, body(aPlace('Renamed')));
      expect(
        (await since(ana, crawlId, before)).map((one) => 'kind' in one && [one.kind, one.id]),
      ).toEqual([
        ['place', expect.any(String)],
        ['check-in', low],
        ['check-in', middle],
        ['check-in', high],
        ['check-in', last.checkInId],
      ]);
    });

    it('a place ID in capitals is the same place, and a check-in ID in capitals the same check-in', async () => {
      const { ana, crawlId, first, second, bors, citas } = await twoStops();
      const before = await end(ana, crawlId);
      // The place the stop is at, in capitals: nothing to do.
      await server.changeVenue(
        ana.token,
        crawlId,
        citas,
        body({ ...second, id: second.id.toUpperCase() }),
      );
      expect(await end(ana, crawlId)).toBe(before);
      // Another place the crawl has, in capitals, for a check-in named in capitals: that place,
      // as the crawl spells it, and no new one.
      await server.changeVenue(
        ana.token,
        crawlId,
        citas.toUpperCase(),
        body({ ...first, id: first.id.toUpperCase(), name: 'A copy' }),
      );
      expect(await since(ana, crawlId, before)).toMatchObject([
        { seq: before + 1, kind: 'check-in', id: citas, record: { id: citas, placeId: first.id } },
      ]);
      expect(placesOfCheckIns(crawlId)).toEqual([first.id, first.id, first.id]);
      expect(server.placesOf(crawlId).map(({ id }) => id)).toEqual([first.id, second.id]);
      // A new place sent in capitals is written in small letters.
      const next = aPlace('Renamed');
      await server.changeVenue(
        ana.token,
        crawlId,
        bors.toUpperCase(),
        body({ ...next, id: next.id.toUpperCase() }),
      );
      expect(server.placesOf(crawlId).map(({ id }) => id)).toEqual([first.id, second.id, next.id]);
      expect(placesOfCheckIns(crawlId)).toEqual([next.id, next.id, next.id]);
    });

    it('someone who left, and someone who was removed, is no member: 404, whatever the stop, and nothing moves', async () => {
      const { ana, bor, cita, crawlId, first, second, bors, citas } = await twoStops();
      // Bor made the first stop and Cita the second: each could change its venue.
      await server.leaveCrawl(cita.token, crawlId);
      await server.removeMember(ana.token, crawlId, bor.personId);
      const before = await end(ana, crawlId);
      for (const [device, checkInId] of [
        [cita, citas],
        [cita, newId()],
        [bor, bors],
        [bor, newId()],
      ] as const) {
        await expectError(
          server.changeVenue(device.token, crawlId, checkInId, body(aPlace('Mine'))),
          404,
          'crawl_not_found',
        );
        await expectError(
          server.changeVenue(device.token, crawlId, checkInId, body(first)),
          404,
          'crawl_not_found',
        );
      }
      expect(await end(ana, crawlId)).toBe(before);
      expect(placesOfCheckIns(crawlId)).toEqual([first.id, first.id, second.id]);
      expect(server.placesOf(crawlId)).toHaveLength(2);
    });

    it('the bound counts what the changes wrote, and a change that fits still goes', async () => {
      const { ana, crawlId, first, bors, citas } = await twoStops();
      server.setVenueChangeRecords(crawlId, VENUE_CHANGE_RECORDS_MAX_PER_CRAWL - 2);
      // One check-in to a place the crawl has: one record.
      await server.changeVenue(ana.token, crawlId, citas, body(first));
      // The stop is three check-ins now: four records with a new place, and one is left.
      await expectError(
        server.changeVenue(ana.token, crawlId, bors, body(aPlace('Again'))),
        409,
        'too_many_changes',
      );
    });
  });
});
