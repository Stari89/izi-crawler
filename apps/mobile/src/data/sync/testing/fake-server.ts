// An API in memory for the tests of the sync. Its rules are those of apps/api that a device can
// see; a script makes it offline, slow or refusing, or changes what it holds.
// The test file mocks expo-crypto (see src/data/testing/expo-crypto-node.ts).
import {
  ACCESS_TOKEN_TTL_SECONDS,
  type ActionEnvelope,
  type AnswerJoinRequest,
  answerJoinRequestSchema,
  type AnswerJoinResponse,
  answerJoinResponseSchema,
  type ApiErrorCode,
  type AskToJoinRequest,
  askToJoinRequestSchema,
  type AskToJoinResponse,
  askToJoinResponseSchema,
  CHALLENGE_TTL_SECONDS,
  type ChallengeRequest,
  challengeRequestSchema,
  type ChallengeResponse,
  challengeResponseSchema,
  changeVenueRequestSchema,
  type ChangeVenueResponse,
  changeVenueResponseSchema,
  CHECK_INS_MAX_PER_CRAWL,
  checkInActionSchema,
  type CheckInRecord,
  CLOCK_TOLERANCE_SECONDS,
  compareCheckIns,
  type CrawlChange,
  type CrawlChangeOnWire,
  crawlChangeSchema,
  type CrawlRecord,
  type CrawlSettingsRequest,
  crawlSettingsRequestSchema,
  type CrawlSettingsResponse,
  crawlSettingsResponseSchema,
  type EndCrawlResponse,
  endCrawlResponseSchema,
  FEED_PAGE_SIZE,
  INVITE_CODE_ALPHABET,
  INVITE_CODE_LENGTH,
  INVITE_MISS_WINDOW_SECONDS,
  INVITE_MISSES_MAX,
  JOIN_REQUESTS_WAITING_MAX,
  type JoinAnswer,
  type LeaveCrawlResponse,
  leaveCrawlResponseSchema,
  type LetsIn,
  type LookUpInviteRequest,
  lookUpInviteRequestSchema,
  type LookUpInviteResponse,
  lookUpInviteResponseSchema,
  type MakeAdminResponse,
  makeAdminResponseSchema,
  type MemberRecord,
  memberRecordSchema,
  type MyCrawlRecord,
  type MyJoinRequestRecord,
  type PersonChange,
  personChangeSchema,
  type PlaceInput,
  type PlaceRecord,
  type PullRequest,
  pullRequestSchema,
  type PullResponse,
  type PushRequest,
  pushRequestSchema,
  type ReceivedActionResult,
  type ReceivedPullResponse,
  receivedPullResponseSchema,
  type ReceivedPushResponse,
  receivedPushResponseSchema,
  REFUSALS,
  type RefusalCode,
  type RegisterDeviceRequest,
  registerDeviceRequestSchema,
  type RegisterDeviceResponse,
  registerDeviceResponseSchema,
  registrationMessage,
  type RemoveMemberResponse,
  removeMemberResponseSchema,
  setNameActionSchema,
  startCrawlActionSchema,
  type StepDownResponse,
  stepDownResponseSchema,
  stopOf,
  tokenMessage,
  type TokenRequest,
  tokenRequestSchema,
  type TokenResponse,
  tokenResponseSchema,
  type UndoCheckInResponse,
  undoCheckInResponseSchema,
  VENUE_CHANGE_RECORDS_MAX_PER_CRAWL,
  workOutStops,
} from '@izi-crawler/shared';

import { now } from '../../clock';
import { fromBase64Url, toBase64Url } from '../../identity/base64url';
import { newId } from '../../ids';
import { randomBytes } from '../../random';
import { verify } from '../../signing';
import { ApiResponseError, ApiUnreachableError, type SyncApi } from '../api';

export const FAKE_SERVER_MARKER = 'izi-fake-server-marker';

export type FakeServer = SyncApi & {
  // The script.
  /** Every call rejects with ApiUnreachableError, before anything is applied. */
  offline(on: boolean): void;
  /** Every answer waits this long, after the call was applied. 0 turns it off. */
  slow(ms: number): void;
  /** The next call of this kind rejects with this error, once. */
  failNext(call: keyof SyncApi, error: Error): void;
  /** The push is applied and its answers are stored, and then it rejects: a lost answer. */
  failNext(
    call:
      | 'push'
      | 'deleteMe'
      | 'endCrawl'
      | 'leaveCrawl'
      | 'changeCrawlSettings'
      | 'askToJoin'
      | 'cancelJoinRequest'
      | 'answerJoinRequest'
      | 'removeMember'
      | 'makeAdmin'
      | 'stepDown'
      | 'undoCheckIn'
      | 'changeVenue',
    error: Error,
    opts: { afterApplying: true },
  ): void;
  /** Refuses the next action of this type that has no stored answer. */
  refuseNext(type: string, code: RefusalCode): void;
  /** The same as a newer server would: with any code, and a reason or none. */
  refuseNextRaw(type: string, refusal: { code: string; reason?: string }): void;
  /** Answers 400 to a push that holds a matching action, before anything is applied. Null turns it off. */
  rejectBatchesWith(predicate: ((action: unknown) => boolean) | null): void;
  expireTokens(): void;
  /** Deletes the device's person with everything of theirs, as DELETE /me does. */
  forgetDevice(deviceId: string): void;
  /** A member change in a crawl's feed. Its person is registered, and is a member from now on. */
  deliver(crawlId: string, record: MemberRecord): void;
  /** A gone change in a crawl's feed. A member's also ends the membership. */
  deliverGone(crawlId: string, kind: 'member' | 'crawl', id: string): void;
  /** A gone crawl in a person's feed, and nothing else: the crawl still answers them. */
  deliverCrawlGone(personId: string, crawlId: string): void;
  /** Any change, as a newer server could send it, in the feed of this person or crawl. */
  deliverRaw(feedId: string, change: object): void;
  /** The crawl ends, as when an admin ends it. Once: an ended crawl stays as it is. */
  crawlEnds(crawlId: string): void;
  /** The name or who lets people in changes, as when another admin changes it. */
  settingsChange(crawlId: string, change: CrawlSettingsRequest): void;
  dropFromCrawl(personId: string, crawlId: string): void;
  /** A member leaves, as the leave call does: the role passes on, and the last one ends it. */
  memberLeaves(crawlId: string, personId: string): void;
  /**
   * An admin removes a member who is no admin, as the remove call does: the crawl's feed says
   * the member is gone, and the person's own feed says the crawl is gone and then, in a
   * `removal` record, which crawl it was and when. From then on they read nothing of it.
   */
  memberRemoved(crawlId: string, personId: string): void;
  /**
   * An admin makes a member who is none an admin, as the make-admin call does: the crawl's feed
   * has the member again, with the role.
   */
  memberMadeAdmin(crawlId: string, personId: string): void;
  /**
   * An admin who is not the only one steps down, as the step-down call does: the crawl's feed
   * has the member again, without the role.
   */
  memberSteppedDown(crawlId: string, personId: string): void;
  /**
   * A crawl another person started: they are registered with this name and have no device. For
   * the tests of someone who asks to join it.
   */
  crawlOf(name: string): { crawlId: string; personId: string; code: string };
  /** Someone who may answer lets the person in or declines, as the answer call does. */
  answerRequest(requestId: string, answer: JoinAnswer): void;
  /**
   * Someone with this name asks to join the crawl: they are registered and have no device. For
   * the tests of whoever answers.
   */
  someoneAsks(
    crawlId: string,
    name: string,
    opts?: { removedEarlier?: boolean },
  ): { requestId: string; personId: string };
  /** The person who asked cancels their waiting request, or closes their declined one. */
  requestCancelled(requestId: string): void;
  /**
   * The member with this name checks in at the place, as the check-in action does: the crawl's
   * feed gets the place when it is new (one the crawl has, by its ID, is used as it is and the
   * copy is ignored) and the check-in. A crawl that is on and has no member with this name gets
   * one first, a plain member with no device. `at` is when it was made, by the server's clock
   * (the server's now when left out), under the action's time rules. Gives the check-in's ID, and
   * throws where the action would be refused.
   */
  someoneChecksIn(crawlId: string, name: string, place: FakePlace, at?: string): string;
  /**
   * The check-in is undone, as the undo call does: the crawl's feed says it is gone. Its ID stays
   * taken and the crawl's cap still counts it.
   */
  checkInUndone(checkInId: string): void;
  /**
   * The venue of the stop that holds this check-in now is changed, as the call does it for an
   * admin: the whole stop moves to the place, which is one the crawl has (by its ID) or a new
   * one, with the position the stop had. Throws when the server would refuse.
   */
  venueChanged(checkInId: string, place: Pick<FakePlace, 'id' | 'name'>): void;
  /** Sets how many records the crawl's changes of venue have written, for the bound's tests. */
  setVenueChangeRecords(crawlId: string, count: number): void;
  /** Changes the next pull's answer, once, after the schema check: it can break any rule. */
  corruptNextPull(change: (response: ReceivedPullResponse) => ReceivedPullResponse): void;
  setPageSize(n: number): void;
  /** The server's now is the device's now plus this. */
  setServerClockOffset(ms: number): void;
  // What tests look at.
  readonly calls: { call: keyof SyncApi; body: unknown }[];
  readonly persons: ReadonlyMap<string, { name: string | null }>;
  readonly crawls: ReadonlyMap<string, CrawlRecord>;
  /** What only members get of a crawl. The code is null once the crawl has ended. */
  readonly details: ReadonlyMap<string, CrawlDetails>;
  /** The requests to join that wait or were declined. Any other has no row, as on the server. */
  readonly requests: ReadonlyMap<string, JoinRequest>;
  /** Who is in each crawl now, by crawl and person. */
  readonly members: ReadonlyMap<
    string,
    ReadonlyMap<string, Pick<MemberRecord, 'isAdmin' | 'joinedAt'>>
  >;
  /** Who left each crawl or was removed from it, by crawl and person. */
  readonly pastMembers: ReadonlyMap<string, ReadonlyMap<string, PastMember>>;
  /** The crawl's check-ins that are not undone, in the order they happened. */
  checkInsOf(crawlId: string): FakeCheckIn[];
  /** The crawl's places, in the order they were made. */
  placesOf(crawlId: string): FakePlace[];
};

/** A place as a test gives it and looks at it. The accuracy is in no record, so it is not here. */
export type FakePlace = { id: string; name: string; lat: number | null; lng: number | null };

/** A check-in as the server holds it. Nobody's (`personId` and `name` null) once its maker is deleted. */
export type FakeCheckIn = Pick<
  CheckInRecord,
  'id' | 'placeId' | 'personId' | 'name' | 'happenedAt'
>;

// `feedSeqAt`: the crawl feed's last number when they went. Someone who left reads up to it
// while the crawl is on.
type PastMember = { how: 'left' | 'removed'; at: string; feedSeqAt: number };

type JoinRequest = {
  id: string;
  crawlId: string;
  personId: string;
  // The code the person asked with: the crawl has none once it has ended.
  code: string;
  status: 'waiting' | 'declined';
  askedAt: string;
  // The person was removed from this crawl before: only an admin may answer. For the script's
  // `someoneAsks`; a person the script removed has a row among the past members that says so.
  removedEarlier?: boolean;
};

// `startedByName`: the starter's name as the crawl keeps it. It follows the starter's own while
// they are in the crawl and it is on, stays as it was once they went, and is null once they
// have deleted their data. Nothing reads a starter's name from `persons`.
type CrawlDetails = {
  inviteCode: string | null;
  letsIn: LetsIn;
  startedBy: string | null;
  startedByName: string | null;
};

// An undone check-in keeps its row: its ID stays taken, and the crawl's cap counts it.
type CheckInRow = CheckInRecord & { undone: boolean };

type Identity = { personId: string; deviceId: string };
type Refused = { status: 'refused'; code: string; reason?: string };
type Outcome = { status: 'accepted' } | Refused;
type Failure = { call: keyof SyncApi; error: Error; afterApplying: boolean };
type Unnumbered<C> = C extends unknown ? Omit<C, 'seq'> : never;

// For a call that answers with no body.
const noBody: Schema<void> = {
  parse: () => undefined,
  safeParse: () => ({ success: true, data: undefined }),
};

interface Schema<T> {
  parse(value: unknown): T;
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

const ACCEPTED: Outcome = { status: 'accepted' };
const refusal = (code: RefusalCode): Refused => ({
  status: 'refused',
  code,
  reason: REFUSALS[code],
});

const apiError = (status: number, code: ApiErrorCode) => new ApiResponseError(status, code);
const scriptError = (message: string) => new Error(`${FAKE_SERVER_MARKER}: ${message}`);

const toSeconds = (ms: number) => Math.floor(ms / 1000);
const toIso = (ms: number) => new Date(ms).toISOString();

function read<T>(schema: Schema<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw apiError(400, 'invalid_request');
  return parsed.data;
}

async function isSignedBy(publicKey: string, message: string, signature: string) {
  try {
    const bytes = new TextEncoder().encode(message);
    return await verify(fromBase64Url(signature), bytes, fromBase64Url(publicKey));
  } catch {
    return false;
  }
}

// When an action happened, by the server's clock.
function correctTime(happenedAt: string, sentAt: string, serverNow: number): number {
  const offset = serverNow - Date.parse(sentAt);
  const isOff = Math.abs(offset) > CLOCK_TOLERANCE_SECONDS * 1000;
  return Math.min(Date.parse(happenedAt) + (isOff ? offset : 0), serverNow);
}

const toResult = (id: string, outcome: Outcome): ReceivedActionResult => ({ id, ...outcome });

export function createFakeServer(): FakeServer {
  // The state. Records are replaced and never changed, so a feed keeps what it was given. Only
  // "Delete my data" puts other records in a feed's older places, with the person's name taken out.
  const persons = new Map<string, { name: string | null }>();
  const nameChangedAt = new Map<string, number>();
  const devices = new Map<string, { personId: string; publicKey: string }>();
  const challenges = new Map<string, { deviceId: string; nonce: string; endsAt: number }>();
  // Kept when the device is deleted, as the real tokens are: only the device's row is gone.
  const tokens = new Map<string, { deviceId: string; endsAtSeconds: number }>();
  const processed = new Map<string, { personId: string; outcome: Outcome }>();
  const crawls = new Map<string, CrawlRecord>();
  const details = new Map<string, CrawlDetails>();
  const members = new Map<string, Map<string, Pick<MemberRecord, 'isAdmin' | 'joinedAt'>>>();
  const requests = new Map<string, JoinRequest>();
  const past = new Map<string, Map<string, PastMember>>();
  // By their own IDs: a place's and a check-in's ID is taken over all crawls.
  const places = new Map<string, PlaceRecord>();
  const checkIns = new Map<string, CheckInRow>();
  // How many records the changes of venue wrote into each crawl's feed.
  const venueChangeRecords = new Map<string, number>();
  // The wrong invite codes of a device, in the window that started with its first.
  const misses = new Map<string, { count: number; windowAt: number }>();
  const personFeeds = new Map<string, PersonChange[]>();
  const crawlFeeds = new Map<string, CrawlChange[]>();

  // The script's state.
  const calls: FakeServer['calls'] = [];
  const failures: Failure[] = [];
  const refusals: { type: string; outcome: Refused }[] = [];
  let isUnreadable: ((action: unknown) => boolean) | null = null;
  let corruptPull: Parameters<FakeServer['corruptNextPull']>[0] | null = null;
  let isOffline = false;
  let delayMs = 0;
  let pageSize = FEED_PAGE_SIZE;
  let clockOffset = 0;

  const serverNow = () => now().getTime() + clockOffset;

  // Checked here, because the answer's schema lets a change it cannot read through as a skipped one.
  function append<C extends PersonChange | CrawlChange>(
    feed: C[],
    schema: Schema<C>,
    change: Unnumbered<C>,
  ) {
    feed.push(schema.parse({ ...change, seq: feed.length + 1 }));
  }
  const appendToPerson = (personId: string, change: Unnumbered<PersonChange>) =>
    append(personFeeds.get(personId)!, personChangeSchema, change);
  const appendToCrawl = (crawlId: string, change: Unnumbered<CrawlChange>) =>
    append(crawlFeeds.get(crawlId)!, crawlChangeSchema, change);

  // `upTo` stands in for the feed's last number in everything: for someone who left, the feed
  // ends where they went.
  function readFeed<C extends { seq: number }>(feed: C[], after: number, upTo = Infinity) {
    const last = Math.min(feed.length, upTo);
    const start = after > last ? 0 : after;
    const changes = feed.slice(start, Math.min(start + pageSize, last));
    return {
      changes,
      position: changes.at(-1)?.seq ?? last,
      more: last > start + pageSize,
    };
  }

  const pastOf = (crawlId: string, personId: string) => past.get(crawlId)?.get(personId);
  function setPast(crawlId: string, personId: string, row: PastMember) {
    if (!past.has(crawlId)) past.set(crawlId, new Map());
    past.get(crawlId)!.set(personId, row);
  }
  // Those who left the crawl and can still read it. Never someone who was removed.
  const leaversOf = (crawlId: string) =>
    [...(past.get(crawlId) ?? [])].filter(([, { how }]) => how === 'left');

  // How far the person may read the crawl's feed: all of it for a member; for someone who left
  // up to where they went, and all of it once the crawl has ended; null for anyone else.
  function accessOf(personId: string, crawlId: string): { upTo?: number } | null {
    if (members.get(crawlId)?.has(personId)) return {};
    const row = pastOf(crawlId, personId);
    if (row?.how !== 'left' || !crawls.has(crawlId)) return null;
    return crawls.get(crawlId)!.endedAt === null ? { upTo: row.feedSeqAt } : {};
  }

  const crawlIdsOf = (personId: string) =>
    [...members].filter(([, of]) => of.has(personId)).map(([crawlId]) => crawlId);

  function appendMember(crawlId: string, personId: string) {
    const member = members.get(crawlId)!.get(personId)!;
    const { name } = persons.get(personId)!;
    const record = { crawlId, personId, name, ...member };
    appendToCrawl(crawlId, { kind: 'member', id: personId, record });
  }

  // With the starter's name as the crawl keeps it, as the real API writes it.
  function appendDetails(crawlId: string) {
    const { inviteCode, letsIn, startedByName } = details.get(crawlId)!;
    const record = { crawlId, inviteCode, letsIn, startedByName };
    appendToCrawl(crawlId, { kind: 'crawl-details', id: crawlId, record });
  }

  // A code no crawl that is on has.
  function newInviteCode(): string {
    for (;;) {
      const code = [...randomBytes(INVITE_CODE_LENGTH)]
        .map((byte) => INVITE_CODE_ALPHABET[byte % INVITE_CODE_ALPHABET.length])
        .join('');
      if (![...details.values()].some(({ inviteCode }) => inviteCode === code)) return code;
    }
  }

  // Requests to join. A request is in its crawl's feed while it waits, and in its person's feed
  // until that feed says it is gone; its last record there (`let-in`, `ended`) is never gone.

  // Until an admin lets them back in, which takes the past row away.
  const wasRemoved = (request: JoinRequest) =>
    request.removedEarlier === true || pastOf(request.crawlId, request.personId)?.how === 'removed';

  // What a person who is not a member gets of the crawl, as it is now.
  function myRecord(
    request: JoinRequest,
    status: MyJoinRequestRecord['status'],
  ): MyJoinRequestRecord {
    const { id, crawlId, code, askedAt } = request;
    const crawl = crawls.get(crawlId);
    const had = details.get(crawlId);
    // Someone who was removed and asks again is told what their removal said and no more: the
    // look-up hides the crawl from them, and asking must not show it.
    if (status === 'waiting' && pastOf(crawlId, request.personId)?.how === 'removed') {
      const removal = personFeeds
        .get(request.personId)
        ?.findLast((change) => change.kind === 'removal' && change.id === crawlId);
      return {
        id,
        crawlId,
        code,
        crawlName: removal?.kind === 'removal' ? removal.record.crawlName : null,
        crawlStartedAt: crawl?.startedAt ?? askedAt,
        startedByName: null,
        memberCount: 0,
        answeredBy: 'admins',
        status,
        askedAt,
      };
    }
    return {
      id,
      crawlId,
      code,
      crawlName: crawl?.name ?? null,
      crawlStartedAt: crawl?.startedAt ?? askedAt,
      startedByName: had?.startedByName ?? null,
      memberCount: members.get(crawlId)?.size ?? 0,
      answeredBy: wasRemoved(request) ? 'admins' : (had?.letsIn ?? 'admins'),
      status,
      askedAt,
    };
  }

  // Nobody is told anything newer of the crawl by how their request ended: that record repeats
  // the card their feed holds already. Only the name of a starter who has deleted their data
  // since is left out: no new record names them.
  function tellPerson(request: JoinRequest, status: MyJoinRequestRecord['status']) {
    const asAsked = status === 'declined' || status === 'ended';
    const held = asAsked ? asItStands(request) : null;
    const starterGone = details.get(request.crawlId)?.startedBy == null;
    const record = held
      ? { ...held, status, startedByName: starterGone ? null : held.startedByName }
      : myRecord(request, status);
    appendToPerson(request.personId, { kind: 'join-request', id: request.id, record });
    return record;
  }

  // The request as the crawl's members get it, with the person's name as it is now.
  function tellCrawl(request: JoinRequest) {
    const { id, crawlId, personId, askedAt } = request;
    const name = persons.get(personId)!.name ?? '';
    const record = { id, crawlId, name, askedAt, removedEarlier: wasRemoved(request) };
    appendToCrawl(crawlId, { kind: 'join-request', id, record });
  }

  // Whether the person may answer the request now, by the rule the answer call keeps: it waits,
  // its crawl is on, and the person is an admin of that crawl, or a member of one that lets its
  // members answer when the requester was not removed earlier. Never someone who left.
  function mayAnswer(personId: string, crawlId: string, requestId: string): boolean {
    const request = requests.get(requestId);
    const member = members.get(crawlId)?.get(personId);
    if (!member || request?.crawlId !== crawlId || request.status !== 'waiting') return false;
    if (crawls.get(crawlId)!.endedAt !== null) return false;
    return member.isAdmin || (details.get(crawlId)!.letsIn === 'members' && !wasRemoved(request));
  }

  // A crawl's change as this reader gets it. A request's record is only for whoever may answer
  // it now, decided at every read, and of such a request only its newest record; for anyone else
  // the change keeps its number and nothing else. A gone is never hidden.
  function forReader(personId: string, crawlId: string, change: CrawlChange): CrawlChangeOnWire {
    if (change.kind !== 'join-request' || !('record' in change)) return change;
    const newest = crawlFeeds
      .get(crawlId)!
      .findLast((one) => one.kind === 'join-request' && one.id === change.id && 'record' in one);
    const theirs = mayAnswer(personId, crawlId, change.id) && newest?.seq === change.seq;
    return theirs ? change : { seq: change.seq };
  }

  // Who may answer the crawl's requests changed, so the waiting ones are written to its feed
  // again, in the order they were asked: for someone who gained the right, who has read past
  // them; and after a gone (`takeAway`) for someone who lost it. `only-admins` are the requests a
  // member who is no admin may not answer and `any-member` the others, both as the crawl is now;
  // `not-removed` are those of people who were not removed earlier, whatever the crawl says (the
  // ones a change of who lets people in moves).
  function showAgain(
    crawlId: string,
    which: 'all' | 'only-admins' | 'any-member' | 'not-removed',
    takeAway: boolean,
  ) {
    const { letsIn } = details.get(crawlId)!;
    const waiting = requestsIn(crawlId)
      .filter(({ status }) => status === 'waiting')
      .sort((a, b) => a.askedAt.localeCompare(b.askedAt) || a.id.localeCompare(b.id));
    for (const request of waiting) {
      const removed = wasRemoved(request);
      const onlyAdmins = letsIn === 'admins' || removed;
      const wanted =
        which === 'all' ||
        (which === 'not-removed' ? !removed : (which === 'only-admins') === onlyAdmins);
      if (!wanted) continue;
      if (takeAway) {
        appendToCrawl(crawlId, { kind: 'join-request', id: request.id, gone: true });
      }
      tellCrawl(request);
    }
  }

  // The request has no row any more. A waiting one was in the crawl's feed, which says so.
  function dropRequest(request: JoinRequest, opts: { tellPerson: boolean }) {
    requests.delete(request.id);
    if (request.status === 'waiting' && crawlFeeds.has(request.crawlId)) {
      appendToCrawl(request.crawlId, { kind: 'join-request', id: request.id, gone: true });
    }
    if (opts.tellPerson && personFeeds.has(request.personId)) {
      appendToPerson(request.personId, { kind: 'join-request', id: request.id, gone: true });
    }
  }

  const requestsOf = (personId: string) =>
    [...requests.values()].filter((request) => request.personId === personId);
  const requestsIn = (crawlId: string) =>
    [...requests.values()].filter((request) => request.crawlId === crawlId);

  // What the end of a crawl does to its requests: a waiting person is told that it ended, a
  // declined one is told nothing more and their request just goes.
  function endRequests(crawlId: string) {
    for (const request of requestsIn(crawlId)) {
      const waited = request.status === 'waiting';
      dropRequest(request, { tellPerson: !waited });
      if (waited) tellPerson(request, 'ended');
    }
  }

  // The crawl that is on and has this code, under the limit on wrong codes: the try is counted
  // first and given back when the code was right, as the real API does. `removed` says what
  // someone who was removed from the crawl gets: the crawl, for asking again, or the 404 of a
  // wrong code, counted as one, for the look-up. Either way their try stays counted: every try
  // with that code costs them one, as a wrong code does.
  function findByCode(
    { deviceId, personId }: Identity,
    code: string,
    opts: { removed: 'found' | 'as-wrong-code' },
  ): string {
    const nowMs = serverNow();
    const had = misses.get(deviceId);
    const window =
      had && had.windowAt > nowMs - INVITE_MISS_WINDOW_SECONDS * 1000 ? had : undefined;
    if (window && window.count >= INVITE_MISSES_MAX) throw apiError(429, 'too_many_tries');
    const counted = { count: (window?.count ?? 0) + 1, windowAt: window?.windowAt ?? nowMs };
    misses.set(deviceId, counted);
    const found = [...details].find(
      ([crawlId, { inviteCode }]) => inviteCode === code && crawls.get(crawlId)!.endedAt === null,
    );
    const isRemoved = found !== undefined && pastOf(found[0], personId)?.how === 'removed';
    if (!found || (isRemoved && opts.removed === 'as-wrong-code')) {
      throw apiError(404, 'invite_not_found');
    }
    if (isRemoved) return found[0];
    if (counted.count > 1) misses.set(deviceId, { ...counted, count: counted.count - 1 });
    else misses.delete(deviceId);
    return found[0];
  }

  // What POST /invites/lookup does. The crawl's ID is not part of the answer.
  // Someone who was removed from the crawl is answered as for a code no crawl has.
  function lookUp(identity: Identity, { code }: LookUpInviteRequest): LookUpInviteResponse {
    const crawlId = findByCode(identity, code, { removed: 'as-wrong-code' });
    const { name, startedAt } = crawls.get(crawlId)!;
    return {
      crawl: {
        name,
        startedAt,
        startedByName: details.get(crawlId)!.startedByName,
        memberCount: members.get(crawlId)!.size,
      },
    };
  }

  // A request as it stands: the last record the person's feed has of it.
  function asItStands(request: JoinRequest): MyJoinRequestRecord {
    const last = personFeeds
      .get(request.personId)!
      .findLast((change) => change.kind === 'join-request' && change.id === request.id);
    if (!last || !('record' in last) || last.kind !== 'join-request') {
      throw scriptError(`the request ${request.id} is in no feed`);
    }
    return last.record;
  }

  // What POST /join-requests does. For someone who was removed from the crawl it is no second
  // look-up: it leaves (or finds) a request of theirs that waits there, or it answers as for a
  // code no crawl has, whatever the refusal would have been, and whatever request of their own
  // the ID names.
  function ask(identity: Identity, body: AskToJoinRequest): AskToJoinResponse {
    const crawlId = findByCode(identity, body.code, { removed: 'found' });
    if (pastOf(crawlId, identity.personId)?.how !== 'removed') {
      return askIn(identity, crawlId, body);
    }
    let answered: AskToJoinResponse;
    try {
      answered = askIn(identity, crawlId, body);
    } catch (error) {
      if (error instanceof ApiResponseError && error.status !== 401) {
        throw apiError(404, 'invite_not_found');
      }
      throw error;
    }
    const { request } = answered;
    if (request.crawlId !== crawlId || request.status !== 'waiting') {
      throw apiError(404, 'invite_not_found');
    }
    return answered;
  }

  // The checks in the real API's order.
  function askIn(
    identity: Identity,
    crawlId: string,
    { requestId, code }: AskToJoinRequest,
  ): AskToJoinResponse {
    const { personId } = identity;
    const same = requests.get(requestId);
    if (same && same.personId !== personId) throw apiError(400, 'invalid_request');
    if (persons.get(personId)!.name === null) throw apiError(409, 'name_required');
    if (crawlIdsOf(personId).some((id) => crawls.get(id)!.endedAt === null)) {
      throw apiError(409, 'already_in_crawl');
    }
    if (same) return { request: asItStands(same) };
    const mine = requestsOf(personId);
    const waiting = mine.find((request) => request.status === 'waiting');
    if (waiting) {
      if (waiting.crawlId === crawlId) return { request: asItStands(waiting) };
      throw apiError(409, 'request_open');
    }
    const inCrawl = requestsIn(crawlId).filter((request) => request.status === 'waiting');
    if (inCrawl.length >= JOIN_REQUESTS_WAITING_MAX) throw apiError(409, 'requests_full');
    // Asking again: a declined request goes.
    for (const declined of mine) dropRequest(declined, { tellPerson: true });
    const request: JoinRequest = {
      id: requestId,
      crawlId,
      personId,
      code,
      status: 'waiting',
      askedAt: toIso(serverNow()),
    };
    requests.set(requestId, request);
    tellCrawl(request);
    return { request: tellPerson(request, 'waiting') };
  }

  // What DELETE /join-requests/:requestId does. A request that is not the caller's, or not
  // there, is done.
  function cancel({ personId }: Identity, requestId: string): void {
    const request = requests.get(requestId);
    if (request?.personId === personId) dropRequest(request, { tellPerson: true });
  }

  // What an answer does to a request that waits: false when the requester is in another crawl
  // by now, and the request just went.
  function applyAnswer(request: JoinRequest, answer: JoinAnswer): boolean {
    const { id: requestId, crawlId, personId } = request;
    if (answer === 'decline') {
      appendToCrawl(crawlId, { kind: 'join-request', id: requestId, gone: true });
      requests.set(requestId, { ...request, status: 'declined' });
      tellPerson(request, 'declined');
      return true;
    }
    // In another crawl by now (a start drops a waiting request, so this is a crawl they were
    // let into elsewhere): the request just goes, as on the server.
    const isElsewhere = [...members].some(
      ([id, crew]) => id !== crawlId && crew.has(personId) && crawls.get(id)?.endedAt === null,
    );
    if (isElsewhere) {
      dropRequest(request, { tellPerson: true });
      return false;
    }
    // Read before the past row goes: the record says who could answer, and only admins could.
    const removed = wasRemoved(request);
    requests.delete(requestId);
    members.get(crawlId)!.set(personId, { isAdmin: false, joinedAt: toIso(serverNow()) });
    // Back in: no longer someone who left, or who was removed.
    past.get(crawlId)?.delete(personId);
    appendMember(crawlId, personId);
    appendToCrawl(crawlId, { kind: 'join-request', id: requestId, gone: true });
    // The starter is back: the crawl shows the name they have now again.
    const had = details.get(crawlId)!;
    const { name } = persons.get(personId)!;
    if (had.startedBy === personId && had.startedByName !== name) {
      details.set(crawlId, { ...had, startedByName: name });
      appendDetails(crawlId);
    }
    // A member may answer the other requests when the crawl says so, and someone who was in the
    // crawl before reads its feed on from where they stopped.
    if (had.letsIn === 'members') showAgain(crawlId, 'any-member', false);
    appendToPerson(personId, {
      kind: 'crawl',
      id: crawlId,
      record: { ...crawls.get(crawlId)!, leftAt: null },
    });
    const record = myRecord(request, 'let-in');
    appendToPerson(personId, {
      kind: 'join-request',
      id: requestId,
      record: removed ? { ...record, answeredBy: 'admins' } : record,
    });
    return true;
  }

  // The script: someone who may answer does, and the first answer counts.
  function answerRequest(requestId: string, answer: JoinAnswer): void {
    const request = requests.get(requestId);
    if (request?.status !== 'waiting') throw scriptError(`no waiting request ${requestId}`);
    applyAnswer(request, answer);
  }

  // What POST /crawls/:crawlId/join-requests/:requestId/answer does: the checks in the real
  // API's order.
  function answerFor(
    { personId }: Identity,
    crawlId: string,
    requestId: string,
    { answer }: AnswerJoinRequest,
  ): AnswerJoinResponse {
    const member = members.get(crawlId)?.get(personId);
    if (!member) throw apiError(404, 'crawl_not_found');
    if (crawls.get(crawlId)!.endedAt !== null) throw apiError(409, 'crawl_ended');
    const request = requests.get(requestId);
    if (request?.crawlId !== crawlId || request.status !== 'waiting') {
      throw apiError(409, 'request_gone');
    }
    const anyMember = details.get(crawlId)!.letsIn === 'members' && !wasRemoved(request);
    if (!member.isAdmin && !anyMember) throw apiError(403, 'not_admin');
    if (!applyAnswer(request, answer)) throw apiError(409, 'request_gone');
    return {};
  }

  // When the crawl has members and no admin, the one who has been in it longest becomes one (on
  // a tie the lowest ID), as the real API does when the last admin deletes their data.
  function passAdminOn(crawlId: string) {
    const crew = members.get(crawlId)!;
    if ([...crew.values()].some(({ isAdmin }) => isAdmin)) return;
    const [next] = [...crew].sort(
      ([idA, a], [idB, b]) => a.joinedAt.localeCompare(b.joinedAt) || idA.localeCompare(idB),
    );
    if (!next) return;
    crew.set(next[0], { ...next[1], isAdmin: true });
    appendMember(crawlId, next[0]);
    // The requests only an admin may answer are theirs now (an ended crawl has none).
    showAgain(crawlId, 'only-admins', false);
  }

  function removeMember(crawlId: string, personId: string) {
    members.get(crawlId)!.delete(personId);
    appendToCrawl(crawlId, { kind: 'member', id: personId, gone: true });
  }

  // Check-ins and places.

  // Whether the person may act in the crawl at that time, and the time it then counts as, as the
  // real API's `mayActAt` answers it. A member may. Someone who left may, for what they did
  // before they left: they are judged by their leaving first, so they are never told that the
  // crawl ended. Anyone else, someone removed too, and a crawl that does not exist get the one
  // answer, before anything of the crawl is looked at.
  function mayActAt(
    personId: string,
    sentCrawlId: string,
    happenedAt: number,
  ): { ok: true; crawlId: string; happenedAt: number } | { ok: false; outcome: Refused } {
    const crawlId = sentCrawlId.toLowerCase();
    const crawl = crawls.get(crawlId);
    const isMember = members.get(crawlId)?.has(personId) === true;
    const row = pastOf(crawlId, personId);
    if (!crawl || (!isMember && row?.how !== 'left')) {
      return { ok: false, outcome: refusal('not_in_crawl') };
    }
    const tolerance = CLOCK_TOLERANCE_SECONDS * 1000;
    let at = happenedAt;
    if (!isMember && row) {
      const left = Date.parse(row.at);
      if (at > left + tolerance) return { ok: false, outcome: refusal('not_in_crawl') };
      at = Math.min(at, left);
    }
    if (crawl.endedAt !== null) {
      const ended = Date.parse(crawl.endedAt);
      if (at > ended + tolerance) return { ok: false, outcome: refusal('crawl_ended') };
      at = Math.min(at, ended);
    }
    return { ok: true, crawlId, happenedAt: Math.max(at, Date.parse(crawl.startedAt)) };
  }

  const appendCheckIn = ({ id, crawlId, placeId, personId, name, happenedAt }: CheckInRow) =>
    appendToCrawl(crawlId, {
      kind: 'check-in',
      id,
      record: { id, crawlId, placeId, personId, name, happenedAt },
    });

  // Writes one check-in, and its place when the crawl does not have it, in the real API's order:
  // the two IDs (a check-in's that is in use, an undone one's too, and a place's that another
  // crawl has), then the cap, which counts every check-in the crawl ever took, then the place if
  // it is new and the check-in, with the person's name as it is now.
  function addCheckIn(
    crawlId: string,
    personId: string,
    sent: { checkInId: string; place: FakePlace; happenedAt: number },
  ): Outcome {
    // A UUID typed in capitals is the same row.
    const checkInId = sent.checkInId.toLowerCase();
    const placeId = sent.place.id.toLowerCase();
    if (checkIns.has(checkInId)) return refusal('invalid_action');
    const had = places.get(placeId);
    if (had && had.crawlId !== crawlId) return refusal('invalid_action');
    const made = [...checkIns.values()].filter((one) => one.crawlId === crawlId).length;
    if (made >= CHECK_INS_MAX_PER_CRAWL) return refusal('crawl_full');
    if (!had) {
      const { name, lat, lng } = sent.place;
      const record: PlaceRecord = {
        id: placeId,
        crawlId,
        name,
        lat,
        lng,
        source: 'user',
        sourceId: null,
        sameAs: null,
        sameAsCheckInId: null,
      };
      places.set(placeId, record);
      appendToCrawl(crawlId, { kind: 'place', id: placeId, record });
    }
    const row: CheckInRow = {
      id: checkInId,
      crawlId,
      placeId,
      personId,
      name: persons.get(personId)!.name,
      happenedAt: toIso(sent.happenedAt),
      undone: false,
    };
    checkIns.set(checkInId, row);
    appendCheckIn(row);
    return ACCEPTED;
  }

  // The check-in action: who may and when comes first, and only then is the crawl looked at.
  function checkIn(
    personId: string,
    sent: { crawlId: string; checkInId: string; place: FakePlace },
    happenedAt: number,
  ): Outcome {
    const may = mayActAt(personId, sent.crawlId, happenedAt);
    if (!may.ok) return may.outcome;
    return addCheckIn(may.crawlId, personId, { ...sent, happenedAt: may.happenedAt });
  }

  const byTime = (a: CheckInRow, b: CheckInRow) =>
    a.happenedAt.localeCompare(b.happenedAt) || a.id.localeCompare(b.id);

  // "Delete my data": what the person checked in stays in the crawl, under nobody's name. Every
  // check-in of theirs is nobody's from now on, undone ones too, and each that is still there is
  // written to the feed again, so a device that had the name loses it. The records the feed
  // already holds are blanked with the person's other records, below.
  function forgetCheckIns(crawlId: string, personId: string) {
    const theirs = [...checkIns.values()].filter(
      (one) => one.crawlId === crawlId && one.personId === personId,
    );
    for (const one of theirs) checkIns.set(one.id, { ...one, personId: null, name: null });
    for (const one of theirs.filter(({ undone }) => !undone).sort(byTime)) {
      appendCheckIn(checkIns.get(one.id)!);
    }
  }

  // Undoing: the check-in keeps its row, marked, and the crawl's feed says it is gone, once.
  function undo(row: CheckInRow) {
    checkIns.set(row.id, { ...row, undone: true });
    appendToCrawl(row.crawlId, { kind: 'check-in', id: row.id, gone: true });
  }

  // The crawl's check-in with this ID that is there: not undone, and not another crawl's. An ID
  // in capitals is the same row; one that is no ID is nobody's.
  function checkInThere(crawlId: string, checkInId: string): CheckInRow | undefined {
    const row = checkIns.get(checkInId.toLowerCase());
    return row && row.crawlId === crawlId && !row.undone ? row : undefined;
  }

  // What POST /crawls/:crawlId/check-ins/:checkInId/undo does: the checks in the real API's
  // order. A second undo is `check_in_gone`.
  function undoFor(
    { personId }: Identity,
    crawlId: string,
    checkInId: string,
  ): UndoCheckInResponse {
    const caller = members.get(crawlId)?.get(personId);
    if (!caller) throw apiError(404, 'crawl_not_found');
    if (crawls.get(crawlId)!.endedAt !== null) throw apiError(409, 'crawl_ended');
    const row = checkInThere(crawlId, checkInId);
    if (!row) throw apiError(409, 'check_in_gone');
    if (!caller.isAdmin && row.personId !== personId) throw apiError(403, 'not_yours');
    undo(row);
    return {};
  }

  // The stop that holds this check-in now, worked out from the check-ins that are there.
  function stopWith(crawlId: string, checkInId: string) {
    const there = [...checkIns.values()].filter((one) => one.crawlId === crawlId && !one.undone);
    const stops = workOutStops(
      there,
      [...places.values()]
        .filter((place) => place.crawlId === crawlId)
        .map(({ id, sameAs }) => ({ id, sameAs })),
    );
    return stopOf(stops, checkInId);
  }

  // Moves a stop, as a whole, to a place, as the real API's `moveStop`: the place the stop has
  // is nothing to do; then the crawl's bound on the records that venue changes write; then a
  // place of another crawl; then the place if it is new, with the position the stop had, and
  // every check-in of the stop at the stop's own place, each written again.
  function moveStop(
    crawlId: string,
    stop: NonNullable<ReturnType<typeof stopWith>>,
    sent: Pick<PlaceInput, 'id' | 'name'>,
  ): 'moved' | 'nothing-to-do' | 'too-many-changes' | 'place-taken' {
    const placeId = sent.id.toLowerCase();
    const found = places.get(placeId);
    const had = found?.crawlId === crawlId ? found : undefined;
    if (had && had.id === stop.placeId) return 'nothing-to-do';
    const moving = stop.checkIns
      .filter((one) => one.placeId === stop.placeId)
      .sort(compareCheckIns);
    if (moving.length === 0) return 'nothing-to-do';
    const records = moving.length + (had ? 0 : 1);
    const written = venueChangeRecords.get(crawlId) ?? 0;
    if (written + records > VENUE_CHANGE_RECORDS_MAX_PER_CRAWL) return 'too-many-changes';
    if (found && !had) return 'place-taken';
    if (!had) {
      const was = places.get(stop.placeId)!;
      const record: PlaceRecord = {
        id: placeId,
        crawlId,
        name: sent.name,
        lat: was.lat,
        lng: was.lng,
        source: 'user',
        sourceId: null,
        sameAs: null,
        sameAsCheckInId: null,
      };
      places.set(placeId, record);
      appendToCrawl(crawlId, { kind: 'place', id: placeId, record });
    }
    for (const one of moving) {
      const row = { ...checkIns.get(one.id)!, placeId };
      checkIns.set(one.id, row);
      appendCheckIn(row);
    }
    venueChangeRecords.set(crawlId, written + records);
    return 'moved';
  }

  // What POST /crawls/:crawlId/check-ins/:checkInId/change-venue does: the checks in the real
  // API's order. The right is judged by the first check-in of the stop as it is now.
  function changeVenueFor(
    { personId }: Identity,
    crawlId: string,
    checkInId: string,
    place: PlaceInput,
  ): ChangeVenueResponse {
    const caller = members.get(crawlId)?.get(personId);
    if (!caller) throw apiError(404, 'crawl_not_found');
    if (crawls.get(crawlId)!.endedAt !== null) throw apiError(409, 'crawl_ended');
    const stop = stopWith(crawlId, checkInId);
    if (!stop) throw apiError(409, 'check_in_gone');
    if (!caller.isAdmin && stop.checkIns[0]!.personId !== personId) {
      throw apiError(403, 'not_yours');
    }
    const came = moveStop(crawlId, stop, place);
    if (came === 'too-many-changes') throw apiError(409, 'too_many_changes');
    if (came === 'place-taken') throw apiError(409, 'place_taken');
    return {};
  }

  // The API calls.

  // Runs one call as the network and the script let it. `work` changes the state in one go, with
  // no await between its reads and its writes, as a transaction does.
  async function answer<T>(
    call: keyof SyncApi,
    body: unknown,
    schema: Schema<T>,
    work: (sent: unknown) => T | Promise<T>,
  ): Promise<T> {
    const sent: unknown = JSON.parse(JSON.stringify(body));
    calls.push({ call, body: sent });
    if (isOffline) throw new ApiUnreachableError('The fake server is offline');
    const next = failures.findIndex((failure) => failure.call === call);
    const failure = next < 0 ? undefined : failures.splice(next, 1)[0];
    try {
      if (failure && !failure.afterApplying) throw failure.error;
      try {
        const result = schema.parse(await work(sent));
        if (!failure) return result;
      } catch (error) {
        // The scripted error hides the server's own, but never a fault of this file.
        if (!failure || !(error instanceof ApiResponseError)) throw error;
      }
      throw failure.error;
    } finally {
      const ms = delayMs;
      if (ms > 0) await new Promise<void>((resolve) => setTimeout(resolve, ms));
    }
  }

  function identify(accessToken: string): Identity {
    if (!/^\S+$/.test(accessToken)) throw apiError(401, 'token_missing');
    const token = tokens.get(accessToken);
    if (!token) throw apiError(401, 'token_invalid');
    if (token.endsAtSeconds <= toSeconds(serverNow())) throw apiError(401, 'token_expired');
    const device = devices.get(token.deviceId);
    if (!device) throw apiError(401, 'token_invalid');
    return { personId: device.personId, deviceId: token.deviceId };
  }

  async function register(request: RegisterDeviceRequest): Promise<RegisterDeviceResponse> {
    const { deviceId, personId, publicKey, signature } = request;
    if (!(await isSignedBy(publicKey, registrationMessage(request), signature))) {
      throw apiError(401, 'signature_invalid');
    }
    const known = devices.get(deviceId);
    if (known) {
      if (known.personId === personId && known.publicKey === publicKey) {
        return { deviceId, personId };
      }
      throw apiError(409, 'device_exists');
    }
    if ([...devices.values()].some((device) => device.publicKey === publicKey)) {
      throw apiError(409, 'device_exists');
    }
    if (persons.has(personId)) throw apiError(409, 'person_exists');

    persons.set(personId, { name: null });
    devices.set(deviceId, { personId, publicKey });
    personFeeds.set(personId, []);
    appendToPerson(personId, { kind: 'profile', id: personId, record: { personId, name: null } });
    return { deviceId, personId };
  }

  function challenge({ deviceId }: ChallengeRequest): ChallengeResponse {
    if (!devices.has(deviceId)) throw apiError(404, 'device_unknown');
    const challengeId = newId();
    const nonce = toBase64Url(randomBytes(32));
    const endsAt = serverNow() + CHALLENGE_TTL_SECONDS * 1000;
    challenges.set(challengeId, { deviceId, nonce, endsAt });
    return { challengeId, nonce, expiresInSeconds: CHALLENGE_TTL_SECONDS };
  }

  async function token({ challengeId, signature }: TokenRequest): Promise<TokenResponse> {
    const taken = challenges.get(challengeId);
    // Taken before the signature is checked: a challenge works once, also for a wrong one.
    challenges.delete(challengeId);
    const device = taken && devices.get(taken.deviceId);
    if (!taken || !device || taken.endsAt <= serverNow()) throw apiError(401, 'challenge_failed');
    const message = tokenMessage({ challengeId, nonce: taken.nonce });
    if (!(await isSignedBy(device.publicKey, message, signature))) {
      throw apiError(401, 'challenge_failed');
    }
    const accessToken = toBase64Url(randomBytes(32));
    const endsAtSeconds = toSeconds(serverNow()) + ACCESS_TOKEN_TTL_SECONDS;
    tokens.set(accessToken, { deviceId: taken.deviceId, endsAtSeconds });
    return { accessToken, expiresInSeconds: ACCESS_TOKEN_TTL_SECONDS };
  }

  function setName(personId: string, name: string, happenedAt: number): Outcome {
    // A newer name stands. On a tie the later one in outbox order wins.
    if ((nameChangedAt.get(personId) ?? -Infinity) > happenedAt) return ACCEPTED;
    persons.set(personId, { name });
    nameChangedAt.set(personId, happenedAt);
    appendToPerson(personId, { kind: 'profile', id: personId, record: { personId, name } });
    // Only into crawls that are on: an ended crawl keeps the names it ended with.
    // The name a crawl keeps for its starter follows them there too, and no `crawl-details` is
    // written for it. A crawl they left or were removed from keeps the name they had.
    for (const crawlId of crawlIdsOf(personId)) {
      if (crawls.get(crawlId)!.endedAt !== null) continue;
      appendMember(crawlId, personId);
      const had = details.get(crawlId)!;
      if (had.startedBy === personId) details.set(crawlId, { ...had, startedByName: name });
    }
    // And onto the request the crawl's members see, while it waits.
    for (const request of requestsOf(personId)) {
      if (request.status === 'waiting') tellCrawl(request);
    }
    return ACCEPTED;
  }

  function startCrawl(personId: string, crawlId: string, happenedAt: number): Outcome {
    if (crawls.has(crawlId)) return refusal('invalid_action');
    if (crawlIdsOf(personId).some((id) => crawls.get(id)!.endedAt === null)) {
      return refusal('already_in_crawl');
    }
    // Whoever starts a crawl of their own no longer waits to be let into another.
    for (const request of requestsOf(personId)) {
      if (request.status === 'waiting') dropRequest(request, { tellPerson: true });
    }
    const startedAt = toIso(happenedAt);
    const record: CrawlRecord = { id: crawlId, name: null, startedAt, endedAt: null };
    crawls.set(crawlId, record);
    members.set(crawlId, new Map([[personId, { isAdmin: true, joinedAt: startedAt }]]));
    details.set(crawlId, {
      inviteCode: newInviteCode(),
      letsIn: 'admins',
      startedBy: personId,
      startedByName: persons.get(personId)!.name,
    });
    crawlFeeds.set(crawlId, []);
    appendToCrawl(crawlId, { kind: 'crawl', id: crawlId, record });
    appendMember(crawlId, personId);
    appendDetails(crawlId);
    appendToPerson(personId, { kind: 'crawl', id: crawlId, record: { ...record, leftAt: null } });
    return ACCEPTED;
  }

  function decide(personId: string, action: ActionEnvelope, happenedAt: number): Outcome {
    const scripted = refusals.findIndex(({ type }) => type === action.type);
    if (scripted >= 0) return refusals.splice(scripted, 1)[0]!.outcome;

    const isAccepted = (id: string) => {
      const stored = processed.get(id);
      return stored?.personId === personId && stored.outcome.status === 'accepted';
    };
    if (!(action.dependsOn ?? []).every(isAccepted)) return refusal('depends_on_refused');

    if (action.type === 'set-name') {
      const parsed = setNameActionSchema.safeParse(action);
      if (parsed.success) return setName(personId, parsed.data.name, happenedAt);
      // `name_length` only when the length is all that is wrong.
      const onlyLength = parsed.error.issues.every(
        ({ path, code }) => path[0] === 'name' && (code === 'too_small' || code === 'too_big'),
      );
      return refusal(onlyLength ? 'name_length' : 'invalid_action');
    }
    if (action.type === 'start-crawl') {
      const parsed = startCrawlActionSchema.safeParse(action);
      if (parsed.success) return startCrawl(personId, parsed.data.crawlId, happenedAt);
    }
    if (action.type === 'check-in') {
      const parsed = checkInActionSchema.safeParse(action);
      if (parsed.success) return checkIn(personId, parsed.data, happenedAt);
    }
    return refusal('invalid_action');
  }

  function push({ personId }: Identity, { sentAt, actions }: PushRequest): ReceivedPushResponse {
    if (isUnreadable && actions.some(isUnreadable)) throw apiError(400, 'invalid_request');
    const batchNow = serverNow();
    const results = actions.map((action) => {
      const stored = processed.get(action.id);
      if (stored) {
        // An ID another person used first is refused, and nothing is stored.
        const isOwn = stored.personId === personId;
        return toResult(action.id, isOwn ? stored.outcome : refusal('invalid_action'));
      }
      const outcome = decide(personId, action, correctTime(action.happenedAt, sentAt, batchNow));
      processed.set(action.id, { personId, outcome });
      return toResult(action.id, outcome);
    });
    return { results };
  }

  function pull({ personId }: Identity, request: PullRequest): PullResponse {
    return {
      person: readFeed(personFeeds.get(personId)!, request.person.after),
      crawls: request.crawls.map(({ crawlId, after }) => {
        const access = accessOf(personId, crawlId);
        if (!access) return { crawlId, status: 'unavailable' };
        const page = readFeed(crawlFeeds.get(crawlId)!, after, access.upTo);
        const changes = page.changes.map((change) => forReader(personId, crawlId, change));
        return { crawlId, status: 'ok', ...page, changes };
      }),
    };
  }

  // Ending an ended crawl changes nothing.
  function endCrawl(crawlId: string): CrawlRecord {
    const crawl = crawls.get(crawlId)!;
    if (crawl.endedAt !== null) return crawl;
    const record = { ...crawl, endedAt: toIso(serverNow()) };
    // First the requests, with the crawl as it was: each waiting one is gone in the crawl's feed.
    endRequests(crawlId);
    crawls.set(crawlId, record);
    // The code goes with the end.
    details.set(crawlId, { ...details.get(crawlId)!, inviteCode: null });
    appendToCrawl(crawlId, { kind: 'crawl', id: crawlId, record });
    appendDetails(crawlId);
    for (const personId of members.get(crawlId)!.keys()) {
      appendToPerson(personId, { kind: 'crawl', id: crawlId, record: { ...record, leftAt: null } });
    }
    // Each of those who left gets the end with the time they left. Someone removed gets nothing.
    for (const [personId, { at }] of leaversOf(crawlId)) {
      if (members.get(crawlId)!.has(personId) || !personFeeds.has(personId)) continue;
      appendToPerson(personId, { kind: 'crawl', id: crawlId, record: { ...record, leftAt: at } });
    }
    return record;
  }

  // What leaving does: the member is gone from the crawl's feed, the requests they could answer
  // are gone and written again for those who still may, the role passes on when they were the
  // last admin, and the last member's going ends the crawl. The leaver reads the feed up to the
  // number it has after all of that.
  function leave(crawlId: string, personId: string): MyCrawlRecord {
    const { isAdmin } = members.get(crawlId)!.get(personId)!;
    const at = toIso(serverNow());
    removeMember(crawlId, personId);
    setPast(crawlId, personId, { how: 'left', at, feedSeqAt: 0 });
    const remain = members.get(crawlId)!.size > 0;
    if (remain) {
      showAgain(crawlId, isAdmin ? 'all' : 'any-member', true);
      if (isAdmin) passAdminOn(crawlId);
    } else {
      // Writes the leaver's own record too: they are among those who left by now.
      endCrawl(crawlId);
    }
    setPast(crawlId, personId, { how: 'left', at, feedSeqAt: crawlFeeds.get(crawlId)!.length });
    const record = { ...crawls.get(crawlId)!, leftAt: at };
    if (remain) appendToPerson(personId, { kind: 'crawl', id: crawlId, record });
    return record;
  }

  // The crawl's record as the feed of someone who left holds it: what a repeated leave is
  // answered with. Never the crawl as it is now.
  function asTheLeaverHasIt(personId: string, crawlId: string): MyCrawlRecord {
    const last = personFeeds
      .get(personId)!
      .findLast((change) => change.kind === 'crawl' && change.id === crawlId);
    if (!last || !('record' in last) || last.kind !== 'crawl') {
      throw scriptError(`someone who left ${crawlId} has no record of it`);
    }
    return last.record;
  }

  // What POST /crawls/:crawlId/leave does: the checks in the real API's order.
  function leaveFor({ personId }: Identity, crawlId: string): LeaveCrawlResponse {
    if (!members.get(crawlId)?.has(personId)) {
      if (pastOf(crawlId, personId)?.how !== 'left') throw apiError(404, 'crawl_not_found');
      return { crawl: asTheLeaverHasIt(personId, crawlId) };
    }
    if (crawls.get(crawlId)!.endedAt !== null) throw apiError(409, 'crawl_ended');
    return { crawl: leave(crawlId, personId) };
  }

  // What POST /crawls/:crawlId/members/:personId/remove does to a member who is no admin.
  function remove(crawlId: string, personId: string): void {
    const crawl = crawls.get(crawlId)!;
    const at = toIso(serverNow());
    removeMember(crawlId, personId);
    setPast(crawlId, personId, { how: 'removed', at, feedSeqAt: crawlFeeds.get(crawlId)!.length });
    appendToPerson(personId, { kind: 'crawl', id: crawlId, gone: true });
    const record = {
      crawlId,
      crawlName: crawl.name,
      crawlStartedAt: crawl.startedAt,
      removedAt: at,
    };
    appendToPerson(personId, { kind: 'removal', id: crawlId, record });
  }

  // What POST /crawls/:crawlId/members/:personId/remove does: the checks in the real API's order.
  // Only after every refusal is a target who is not in the crawl answered as done.
  function removeFor(
    { personId }: Identity,
    crawlId: string,
    targetId: string,
  ): RemoveMemberResponse {
    const caller = members.get(crawlId)?.get(personId);
    if (!caller) throw apiError(404, 'crawl_not_found');
    if (crawls.get(crawlId)!.endedAt !== null) throw apiError(409, 'crawl_ended');
    // An ID typed in capitals is the same person. One that is no ID is nobody's.
    const gone = targetId.toLowerCase();
    const target = members.get(crawlId)!.get(gone);
    if (target?.isAdmin) throw apiError(403, 'target_is_admin');
    if (!caller.isAdmin) throw apiError(403, 'not_admin');
    if (target) remove(crawlId, gone);
    return {};
  }

  // The member's role, and their record in the crawl's feed. The requests only an admin may
  // answer are written again: for a new admin, who has read past them, and after a gone for one
  // who stepped down.
  function setRole(crawlId: string, personId: string, isAdmin: boolean): void {
    const crew = members.get(crawlId)!;
    crew.set(personId, { ...crew.get(personId)!, isAdmin });
    appendMember(crawlId, personId);
    showAgain(crawlId, 'only-admins', !isAdmin);
  }

  const adminCount = (crawlId: string) =>
    [...members.get(crawlId)!.values()].filter(({ isAdmin }) => isAdmin).length;

  // What POST /crawls/:crawlId/members/:personId/make-admin does: the checks in the real API's
  // order. Only after every refusal is a target who is an admin already answered as done.
  function makeAdminFor(
    { personId }: Identity,
    crawlId: string,
    targetId: string,
  ): MakeAdminResponse {
    const caller = members.get(crawlId)?.get(personId);
    if (!caller) throw apiError(404, 'crawl_not_found');
    if (crawls.get(crawlId)!.endedAt !== null) throw apiError(409, 'crawl_ended');
    const chosen = targetId.toLowerCase();
    const target = members.get(crawlId)!.get(chosen);
    if (!target) throw apiError(409, 'member_gone');
    if (!caller.isAdmin) throw apiError(403, 'not_admin');
    if (!target.isAdmin) setRole(crawlId, chosen, true);
    return {};
  }

  // What POST /crawls/:crawlId/step-down does: a member who is no admin is answered as done.
  function stepDownFor({ personId }: Identity, crawlId: string): StepDownResponse {
    const caller = members.get(crawlId)?.get(personId);
    if (!caller) throw apiError(404, 'crawl_not_found');
    if (crawls.get(crawlId)!.endedAt !== null) throw apiError(409, 'crawl_ended');
    if (!caller.isAdmin) return {};
    if (adminCount(crawlId) < 2) throw apiError(409, 'only_admin');
    setRole(crawlId, personId, false);
    return {};
  }

  // What POST /crawls/:crawlId/end does: a member who is an admin ends it for everyone.
  function endCrawlFor({ personId }: Identity, crawlId: string): EndCrawlResponse {
    const member = members.get(crawlId)?.get(personId);
    if (!member) throw apiError(404, 'crawl_not_found');
    if (!member.isAdmin) throw apiError(403, 'not_admin');
    return { crawl: endCrawl(crawlId) };
  }

  // A key that is left out, or that says what the crawl has, changes nothing and writes nothing.
  // The name goes to the crawl's feed only.
  function changeSettings(crawlId: string, { name, letsIn }: CrawlSettingsRequest): void {
    const crawl = crawls.get(crawlId)!;
    if (name !== undefined && name !== crawl.name) {
      const record = { ...crawl, name };
      crawls.set(crawlId, record);
      appendToCrawl(crawlId, { kind: 'crawl', id: crawlId, record });
    }
    const had = details.get(crawlId)!;
    if (letsIn !== undefined && letsIn !== had.letsIn) {
      details.set(crawlId, { ...had, letsIn });
      appendDetails(crawlId);
      // Every waiting person is told again who answers. Not someone who was removed: an admin
      // answers them before and after.
      for (const request of requestsIn(crawlId)) {
        if (request.status === 'waiting' && !wasRemoved(request)) tellPerson(request, 'waiting');
      }
      // The members who are no admins get those requests, or lose them.
      showAgain(crawlId, 'not-removed', letsIn === 'admins');
    }
  }

  // What POST /crawls/:crawlId/settings does: the checks in the real API's order.
  function changeSettingsFor(
    { personId }: Identity,
    crawlId: string,
    request: CrawlSettingsRequest,
  ): CrawlSettingsResponse {
    const member = members.get(crawlId)?.get(personId);
    if (!member) throw apiError(404, 'crawl_not_found');
    if (!member.isAdmin) throw apiError(403, 'not_admin');
    if (crawls.get(crawlId)!.endedAt !== null) throw apiError(409, 'crawl_ended');
    changeSettings(crawlId, request);
    return {};
  }

  // What DELETE /me does: the device's person goes, with everything of theirs.
  function deletePersonOf(deviceId: string): void {
    const device = devices.get(deviceId);
    if (!device) throw scriptError(`no device ${deviceId}`);
    const { personId } = device;
    // Read before anything goes: the crawls they started, and every request they ever made.
    const started = new Set(
      [...details].filter(([, had]) => had.startedBy === personId).map(([id]) => id),
    );
    const asked = new Set(
      personFeeds
        .get(personId)!
        .filter((change) => change.kind === 'join-request')
        .map((change) => change.id),
    );
    // Their own requests go, and nobody is left to tell.
    for (const request of requestsOf(personId)) dropRequest(request, { tellPerson: false });
    // A crawl that goes takes its places and check-ins with it.
    const deleteCrawl = (crawlId: string) => {
      for (const table of [crawls, members, crawlFeeds, details, past]) table.delete(crawlId);
      for (const table of [places, checkIns]) {
        for (const [id, row] of table) if (row.crawlId === crawlId) table.delete(id);
      }
    };
    // Their check-ins stay, as nobody's, in every crawl that has one: one they left or were
    // removed from too, and an ended one. Written before the crawl is told that they are gone.
    for (const crawlId of [...crawlFeeds.keys()].sort()) forgetCheckIns(crawlId, personId);
    // The person's own rows of an earlier going go first: they are no reader of anything.
    const wentFrom = [...past].filter(([, rows]) => rows.delete(personId)).map(([id]) => id);
    const hasReaders = (crawlId: string) =>
      members.get(crawlId)!.size > 0 || leaversOf(crawlId).length > 0;
    for (const crawlId of crawlIdsOf(personId)) {
      removeMember(crawlId, personId);
      if (members.get(crawlId)!.size > 0) {
        // In an ended crawl too: a crawl with members has an admin.
        passAdminOn(crawlId);
        continue;
      }
      // The starter is gone by the time the crawl's last records are written.
      const had = details.get(crawlId)!;
      if (had.startedBy === personId) {
        details.set(crawlId, { ...had, startedBy: null, startedByName: null });
      }
      if (hasReaders(crawlId)) {
        // Only those who left are left: the crawl ends, so that they keep it. One that had
        // ended already tells them that its starter is unknown now.
        const hadEnded = crawls.get(crawlId)!.endedAt !== null;
        endCrawl(crawlId);
        if (hadEnded && had.startedBy === personId) appendDetails(crawlId);
      } else {
        // Nobody waits for ever for a crawl that is gone.
        endRequests(crawlId);
        deleteCrawl(crawlId);
      }
    }
    // An ended crawl nobody can read again is deleted.
    for (const crawlId of wentFrom) {
      if (crawls.get(crawlId)?.endedAt != null && !hasReaders(crawlId)) deleteCrawl(crawlId);
    }
    // Who started a crawl is then unknown, and the crawl tells its members so: an ended one too,
    // because their devices hold the name until they are told.
    for (const [crawlId, had] of details) {
      if (had.startedBy !== personId) continue;
      details.set(crawlId, { ...had, startedBy: null, startedByName: null });
      appendDetails(crawlId);
    }
    // The person's name goes from what the feeds of the crawls that are kept already hold, in
    // place and with the same numbers: from their older member records, from every record of a
    // request of theirs and, in a crawl they started, from the older details. The records of
    // their check-ins, found by the person in the record, lose the person's ID too, those of
    // check-ins undone since as well. The devices that read those records before are put right
    // by what was appended above.
    for (const [crawlId, feed] of crawlFeeds) {
      const blanked = feed.map((change): CrawlChange => {
        if (!('record' in change)) return change;
        if (change.kind === 'member' && change.id === personId) {
          return { ...change, record: { ...change.record, name: null } };
        }
        if (change.kind === 'join-request' && asked.has(change.id)) {
          return { ...change, record: { ...change.record, name: '' } };
        }
        if (change.kind === 'crawl-details' && started.has(crawlId)) {
          return { ...change, record: { ...change.record, startedByName: null } };
        }
        if (change.kind === 'check-in' && change.record.personId === personId) {
          return { ...change, record: { ...change.record, personId: null, name: null } };
        }
        return change;
      });
      crawlFeeds.set(crawlId, blanked);
    }
    for (const [id, { personId: owner }] of devices) if (owner === personId) devices.delete(id);
    for (const [id, { deviceId: owner }] of challenges) {
      if (!devices.has(owner)) challenges.delete(id);
    }
    for (const [id, { personId: owner }] of processed) {
      if (owner === personId) processed.delete(id);
    }
    for (const table of [persons, nameChangedAt, personFeeds]) table.delete(personId);
  }

  return {
    // No body either way. The script's failure can come after the person is gone: a lost answer.
    deleteMe: (accessToken) =>
      answer('deleteMe', null, noBody, () => deletePersonOf(identify(accessToken).deviceId)),
    // No body: the crawl is in the address.
    endCrawl: (accessToken, crawlId) =>
      answer('endCrawl', { crawlId }, endCrawlResponseSchema, () =>
        endCrawlFor(identify(accessToken), crawlId),
      ),
    leaveCrawl: (accessToken, crawlId) =>
      answer('leaveCrawl', { crawlId }, leaveCrawlResponseSchema, () =>
        leaveFor(identify(accessToken), crawlId),
      ),
    // The token is checked before the body.
    changeCrawlSettings: (accessToken, crawlId, body) =>
      answer('changeCrawlSettings', { crawlId, ...body }, crawlSettingsResponseSchema, () => {
        const identity = identify(accessToken);
        return changeSettingsFor(identity, crawlId, read(crawlSettingsRequestSchema, body));
      }),
    lookUpInvite: (accessToken, body) =>
      answer('lookUpInvite', body, lookUpInviteResponseSchema, (sent) =>
        lookUp(identify(accessToken), read(lookUpInviteRequestSchema, sent)),
      ),
    askToJoin: (accessToken, body) =>
      answer('askToJoin', body, askToJoinResponseSchema, (sent) =>
        ask(identify(accessToken), read(askToJoinRequestSchema, sent)),
      ),
    cancelJoinRequest: (accessToken, requestId) =>
      answer('cancelJoinRequest', { requestId }, noBody, () =>
        cancel(identify(accessToken), requestId),
      ),
    // The token is checked before the body.
    answerJoinRequest: (accessToken, crawlId, requestId, body) =>
      answer('answerJoinRequest', { crawlId, requestId, ...body }, answerJoinResponseSchema, () => {
        const identity = identify(accessToken);
        return answerFor(identity, crawlId, requestId, read(answerJoinRequestSchema, body));
      }),
    // No body: the crawl and the person are in the address.
    removeMember: (accessToken, crawlId, personId) =>
      answer('removeMember', { crawlId, personId }, removeMemberResponseSchema, () =>
        removeFor(identify(accessToken), crawlId, personId),
      ),
    makeAdmin: (accessToken, crawlId, personId) =>
      answer('makeAdmin', { crawlId, personId }, makeAdminResponseSchema, () =>
        makeAdminFor(identify(accessToken), crawlId, personId),
      ),
    stepDown: (accessToken, crawlId) =>
      answer('stepDown', { crawlId }, stepDownResponseSchema, () =>
        stepDownFor(identify(accessToken), crawlId),
      ),
    undoCheckIn: (accessToken, crawlId, checkInId) =>
      answer('undoCheckIn', { crawlId, checkInId }, undoCheckInResponseSchema, () =>
        undoFor(identify(accessToken), crawlId, checkInId),
      ),
    // The token is checked first, then the body's shape, for everyone.
    changeVenue: (accessToken, crawlId, checkInId, body) =>
      answer('changeVenue', { crawlId, checkInId, ...body }, changeVenueResponseSchema, () => {
        const identity = identify(accessToken);
        const { place } = read(changeVenueRequestSchema, body);
        return changeVenueFor(identity, crawlId, checkInId, place);
      }),
    registerDevice: (body) =>
      answer('registerDevice', body, registerDeviceResponseSchema, (sent) =>
        register(read(registerDeviceRequestSchema, sent)),
      ),
    challenge: (body) =>
      answer('challenge', body, challengeResponseSchema, (sent) =>
        challenge(read(challengeRequestSchema, sent)),
      ),
    token: (body) =>
      answer('token', body, tokenResponseSchema, (sent) => token(read(tokenRequestSchema, sent))),
    // The token is checked before the body.
    push: (accessToken, body) =>
      answer('push', body, receivedPushResponseSchema, (sent) =>
        push(identify(accessToken), read(pushRequestSchema, sent)),
      ),
    async pull(accessToken, body) {
      // Read as a device reads it: a change that is sent as its number alone is a skipped one.
      const response = await answer('pull', body, receivedPullResponseSchema, (sent) =>
        receivedPullResponseSchema.parse(
          pull(identify(accessToken), read(pullRequestSchema, sent)),
        ),
      );
      const corrupt = corruptPull;
      corruptPull = null;
      return corrupt ? corrupt(response) : response;
    },

    // The script.

    offline(on) {
      isOffline = on;
    },
    slow(ms) {
      delayMs = ms;
    },
    failNext(call: keyof SyncApi, error: Error, opts?: { afterApplying: true }) {
      failures.push({ call, error, afterApplying: opts?.afterApplying ?? false });
    },
    refuseNext(type, code) {
      refusals.push({ type, outcome: refusal(code) });
    },
    refuseNextRaw(type, { code, reason }) {
      refusals.push({ type, outcome: { status: 'refused', code, reason } });
    },
    rejectBatchesWith(predicate) {
      isUnreadable = predicate;
    },
    expireTokens() {
      for (const [accessToken, { deviceId }] of tokens) {
        tokens.set(accessToken, { deviceId, endsAtSeconds: -Infinity });
      }
    },
    forgetDevice: deletePersonOf,
    deliver(crawlId, record) {
      const { personId, isAdmin, joinedAt } = memberRecordSchema.parse(record);
      if (!crawls.has(crawlId)) throw scriptError(`no crawl ${crawlId}`);
      if (record.crawlId !== crawlId) throw scriptError(`a record of crawl ${record.crawlId}`);
      if (!persons.has(personId)) throw scriptError(`no person ${personId}, register them first`);
      members.get(crawlId)!.set(personId, { isAdmin, joinedAt });
      appendToCrawl(crawlId, { kind: 'member', id: personId, record: { ...record } });
    },
    deliverGone(crawlId, kind, id) {
      if (!crawls.has(crawlId)) throw scriptError(`no crawl ${crawlId}`);
      if (kind === 'member') removeMember(crawlId, id);
      else appendToCrawl(crawlId, { kind, id, gone: true });
    },
    deliverCrawlGone(personId, crawlId) {
      if (!persons.has(personId)) throw scriptError(`no person ${personId}`);
      appendToPerson(personId, { kind: 'crawl', id: crawlId, gone: true });
    },
    deliverRaw(feedId, change) {
      const feed: unknown[] | undefined = personFeeds.get(feedId) ?? crawlFeeds.get(feedId);
      if (!feed) throw scriptError(`no person or crawl ${feedId}`);
      feed.push({ ...change, seq: feed.length + 1 });
    },
    crawlEnds(crawlId) {
      if (!crawls.has(crawlId)) throw scriptError(`no crawl ${crawlId}`);
      endCrawl(crawlId);
    },
    settingsChange(crawlId, change) {
      if (!crawls.has(crawlId)) throw scriptError(`no crawl ${crawlId}`);
      changeSettings(crawlId, crawlSettingsRequestSchema.parse(change));
    },
    dropFromCrawl(personId, crawlId) {
      if (!members.get(crawlId)?.has(personId)) {
        throw scriptError(`no person ${personId} in a crawl ${crawlId}`);
      }
      removeMember(crawlId, personId);
    },
    memberLeaves(crawlId, personId) {
      if (!members.get(crawlId)?.has(personId) || crawls.get(crawlId)!.endedAt !== null) {
        throw scriptError(`no person ${personId} in a crawl ${crawlId} that is on`);
      }
      leave(crawlId, personId);
    },
    memberRemoved(crawlId, personId) {
      const member = members.get(crawlId)?.get(personId);
      if (!member || crawls.get(crawlId)!.endedAt !== null) {
        throw scriptError(`no person ${personId} in a crawl ${crawlId} that is on`);
      }
      if (member.isAdmin) throw scriptError(`${personId} is an admin: nobody removes an admin`);
      remove(crawlId, personId);
    },
    memberMadeAdmin(crawlId, personId) {
      const member = members.get(crawlId)?.get(personId);
      if (!member || crawls.get(crawlId)!.endedAt !== null) {
        throw scriptError(`no person ${personId} in a crawl ${crawlId} that is on`);
      }
      if (member.isAdmin) throw scriptError(`${personId} is an admin already`);
      setRole(crawlId, personId, true);
    },
    memberSteppedDown(crawlId, personId) {
      const member = members.get(crawlId)?.get(personId);
      if (!member || crawls.get(crawlId)!.endedAt !== null) {
        throw scriptError(`no person ${personId} in a crawl ${crawlId} that is on`);
      }
      if (!member.isAdmin) throw scriptError(`${personId} is no admin`);
      if (adminCount(crawlId) < 2) {
        throw scriptError(`${personId} is the only admin: the only admin cannot step down`);
      }
      setRole(crawlId, personId, false);
    },
    crawlOf(name) {
      const personId = newId();
      const crawlId = newId();
      persons.set(personId, { name });
      personFeeds.set(personId, []);
      appendToPerson(personId, { kind: 'profile', id: personId, record: { personId, name } });
      startCrawl(personId, crawlId, serverNow());
      return { crawlId, personId, code: details.get(crawlId)!.inviteCode! };
    },
    answerRequest,
    someoneAsks(crawlId, name, opts = {}) {
      if (crawls.get(crawlId)?.endedAt !== null)
        throw scriptError(`no crawl ${crawlId} that is on`);
      const personId = newId();
      persons.set(personId, { name });
      personFeeds.set(personId, []);
      appendToPerson(personId, { kind: 'profile', id: personId, record: { personId, name } });
      const request: JoinRequest = {
        id: newId(),
        crawlId,
        personId,
        code: details.get(crawlId)!.inviteCode!,
        status: 'waiting',
        askedAt: toIso(serverNow()),
        removedEarlier: opts.removedEarlier ?? false,
      };
      requests.set(request.id, request);
      tellCrawl(request);
      tellPerson(request, 'waiting');
      return { requestId: request.id, personId };
    },
    requestCancelled(requestId) {
      const request = requests.get(requestId);
      if (!request) throw scriptError(`no request ${requestId}`);
      dropRequest(request, { tellPerson: true });
    },
    someoneChecksIn(crawlId, name, place, at) {
      const crawl = crawls.get(crawlId);
      if (!crawl) throw scriptError(`no crawl ${crawlId}`);
      const crew = members.get(crawlId)!;
      let personId = [...crew.keys()].find((id) => persons.get(id)?.name === name);
      if (personId === undefined) {
        if (crawl.endedAt !== null) {
          throw scriptError(`no member ${name} in the crawl ${crawlId}, which has ended`);
        }
        personId = newId();
        persons.set(personId, { name });
        personFeeds.set(personId, []);
        appendToPerson(personId, { kind: 'profile', id: personId, record: { personId, name } });
        crew.set(personId, { isAdmin: false, joinedAt: toIso(serverNow()) });
        appendMember(crawlId, personId);
        appendToPerson(personId, {
          kind: 'crawl',
          id: crawlId,
          record: { ...crawl, leftAt: null },
        });
      }
      const checkInId = newId();
      // Never after the server's now, as a pushed action's time.
      const happenedAt = Math.min(at === undefined ? Infinity : Date.parse(at), serverNow());
      const outcome = checkIn(personId, { crawlId, checkInId, place }, happenedAt);
      if (outcome.status === 'refused') {
        throw scriptError(`the check-in in ${crawlId} is refused: ${outcome.code}`);
      }
      return checkInId;
    },
    checkInUndone(checkInId) {
      const row = checkIns.get(checkInId);
      if (!row || row.undone) throw scriptError(`no check-in ${checkInId}`);
      undo(row);
    },
    venueChanged(checkInId, place) {
      const row = checkIns.get(checkInId);
      const stop = row && !row.undone ? stopWith(row.crawlId, checkInId) : undefined;
      if (!row || !stop) throw scriptError(`no check-in ${checkInId}`);
      if (crawls.get(row.crawlId)!.endedAt !== null) {
        throw scriptError(`the crawl ${row.crawlId} has ended`);
      }
      const came = moveStop(row.crawlId, stop, place);
      if (came !== 'moved') throw scriptError(`the venue of ${checkInId} is not changed: ${came}`);
    },
    setVenueChangeRecords(crawlId, count) {
      venueChangeRecords.set(crawlId, count);
    },
    corruptNextPull(change) {
      corruptPull = change;
    },
    setPageSize(n) {
      pageSize = n;
    },
    setServerClockOffset(ms) {
      clockOffset = ms;
    },

    calls,
    persons,
    crawls,
    details,
    requests,
    members,
    pastMembers: past,
    checkInsOf(crawlId) {
      return [...checkIns.values()]
        .filter((one) => one.crawlId === crawlId && !one.undone)
        .sort(byTime)
        .map(({ id, placeId, personId, name, happenedAt }) => ({
          id,
          placeId,
          personId,
          name,
          happenedAt,
        }));
    },
    placesOf(crawlId) {
      return [...places.values()]
        .filter((one) => one.crawlId === crawlId)
        .map(({ id, name, lat, lng }) => ({ id, name, lat, lng }));
    },
  };
}
