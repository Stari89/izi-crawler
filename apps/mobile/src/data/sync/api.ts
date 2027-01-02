import type {
  AnswerJoinRequest,
  AnswerJoinResponse,
  ApiErrorCode,
  AskToJoinRequest,
  AskToJoinResponse,
  ChallengeRequest,
  ChallengeResponse,
  ChangeVenueRequest,
  ChangeVenueResponse,
  CrawlSettingsRequest,
  CrawlSettingsResponse,
  EndCrawlResponse,
  LeaveCrawlResponse,
  LookUpInviteRequest,
  LookUpInviteResponse,
  MakeAdminResponse,
  PullRequest,
  PushRequest,
  ReceivedPullResponse,
  ReceivedPushResponse,
  RegisterDeviceRequest,
  RegisterDeviceResponse,
  RemoveMemberResponse,
  StepDownResponse,
  TokenRequest,
  TokenResponse,
  UndoCheckInResponse,
} from '@izi-crawler/shared';

/**
 * The one way the device's sync reaches the API. A call rejects with `ApiUnreachableError` or
 * `ApiResponseError`.
 */
export interface SyncApi {
  registerDevice(body: RegisterDeviceRequest): Promise<RegisterDeviceResponse>;
  challenge(body: ChallengeRequest): Promise<ChallengeResponse>;
  token(body: TokenRequest): Promise<TokenResponse>;
  push(accessToken: string, body: PushRequest): Promise<ReceivedPushResponse>;
  pull(accessToken: string, body: PullRequest): Promise<ReceivedPullResponse>;
  /** Ends a crawl the caller is an admin of, for everyone. Not part of a sync cycle. */
  endCrawl(accessToken: string, crawlId: string): Promise<EndCrawlResponse>;
  /**
   * Takes the caller out of a crawl that is on; the last member's leave ends it. The answer is
   * the crawl as the caller's own feed has it from then on. Someone who left already is answered
   * the same way, so it is safe to send twice; anyone else who is no member gets 404. Not part of
   * a sync cycle; the feeds bring the change.
   */
  leaveCrawl(accessToken: string, crawlId: string): Promise<LeaveCrawlResponse>;
  /**
   * Changes the name or who lets people in, of a crawl that is on and that the caller is an admin
   * of. A key that is left out stays as it is. Not part of a sync cycle; the feed brings the change.
   */
  changeCrawlSettings(
    accessToken: string,
    crawlId: string,
    body: CrawlSettingsRequest,
  ): Promise<CrawlSettingsResponse>;
  /**
   * What someone with an invite code may see of its crawl. A wrong code is 404 `invite_not_found`
   * and counts against the device; after too many, 429 `too_many_tries`. It changes nothing.
   */
  lookUpInvite(accessToken: string, body: LookUpInviteRequest): Promise<LookUpInviteResponse>;
  /**
   * Asks to join the crawl that has this code. Safe to send twice. Not part of a sync cycle; the
   * person's feed brings the request.
   */
  askToJoin(accessToken: string, body: AskToJoinRequest): Promise<AskToJoinResponse>;
  /**
   * Cancels the caller's waiting request, or closes their declined one. A request that is not
   * there is done. Not part of a sync cycle; the person's feed says that it is gone.
   */
  cancelJoinRequest(accessToken: string, requestId: string): Promise<void>;
  /**
   * Lets the person who asked into the crawl, or declines. For an admin, and for any member when
   * the crawl says so. The first answer counts: a request that no longer waits is 409
   * `request_gone`. Not part of a sync cycle; the crawl's feed brings the new member and takes
   * the request away.
   */
  answerJoinRequest(
    accessToken: string,
    crawlId: string,
    requestId: string,
    body: AnswerJoinRequest,
  ): Promise<AnswerJoinResponse>;
  /**
   * Removes a member who is no admin from a crawl that is on. For an admin: anyone else gets 403
   * `not_admin`, and nobody removes an admin, themselves included (403 `target_is_admin`, which
   * comes first). Someone who is not in the crawl, or no longer, is done. Not part of a sync
   * cycle; the crawl's feed takes the member away. Never sent again by itself: sent again later
   * it acts on the crawl as it is then, and would remove someone who was let back in meanwhile.
   */
  removeMember(
    accessToken: string,
    crawlId: string,
    personId: string,
  ): Promise<RemoveMemberResponse>;
  /**
   * Makes a member of a crawl that is on an admin, one among equals. For an admin (403
   * `not_admin`). Someone who is not in the crawl any more is 409 `member_gone`, which comes
   * first; someone who is an admin already is done. Not part of a sync cycle; the crawl's feed
   * brings the member's new role. Never sent again by itself: sent again later it acts on the
   * crawl as it is then, and would give the role back to someone who stepped down meanwhile.
   */
  makeAdmin(accessToken: string, crawlId: string, personId: string): Promise<MakeAdminResponse>;
  /**
   * The caller stops being an admin of a crawl that is on, and stays a member. The only admin
   * cannot: 409 `only_admin`. A member who is no admin is done. Not part of a sync cycle; the
   * crawl's feed brings the caller's new role. Never sent again by itself: sent again later it
   * acts on the crawl as it is then, and would take away a role given back meanwhile.
   */
  stepDown(accessToken: string, crawlId: string): Promise<StepDownResponse>;
  /**
   * Undoes one check-in of a crawl that is on. For the member who made it and for an admin (403
   * `not_yours`). A check-in that is not there, or no longer, is 409 `check_in_gone`: after an
   * undo that means it was done. Not part of a sync cycle; the crawl's feed takes the check-in
   * away. Never sent again by itself.
   */
  undoCheckIn(
    accessToken: string,
    crawlId: string,
    checkInId: string,
  ): Promise<UndoCheckInResponse>;
  /**
   * Moves the stop that holds this check-in now, as a whole, to the place: one the crawl has (by
   * its ID) or a new one, which takes the position the stop had. For the member who made the
   * stop's first check-in and for an admin (403 `not_yours`). 409 `check_in_gone` when the
   * check-in is not there (nothing moved; the stop may still be there through its others), 409
   * `too_many_changes` once the crawl's venues were changed too often (for the rest of the
   * crawl), 409 `place_taken` for a place ID of another crawl. The place the stop already has is
   * done. Not part of a sync cycle; the crawl's feed brings the change. Never sent again by
   * itself: sent again later it acts on the stop as it is then.
   */
  changeVenue(
    accessToken: string,
    crawlId: string,
    checkInId: string,
    body: ChangeVenueRequest,
  ): Promise<ChangeVenueResponse>;
  /** Deletes the caller's person, their devices and what hangs off them. Not part of a sync cycle. */
  deleteMe(accessToken: string): Promise<void>;
  /**
   * Ends every call in flight, and every later one, with `ApiUnreachableError`, at once. For
   * a browser tab that lost the data to a newer tab, which waits for this one to finish.
   */
  close?(): void;
}

/** No answer from the API: no network, a timeout, or a gateway that cannot reach it. */
export class ApiUnreachableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiUnreachableError';
  }
}

/** The API answered, but not with what was asked for. */
export class ApiResponseError extends Error {
  readonly status: number;
  /** Null when the answer carries none of the API's own codes. */
  readonly code: ApiErrorCode | null;

  constructor(status: number, code: ApiErrorCode | null) {
    super(`The API answered ${status} (${code ?? 'no code'})`);
    this.name = 'ApiResponseError';
    this.status = status;
    this.code = code;
  }
}
