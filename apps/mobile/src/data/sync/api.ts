import type {
  ApiErrorCode,
  ChallengeRequest,
  ChallengeResponse,
  CrawlSettingsRequest,
  CrawlSettingsResponse,
  EndCrawlResponse,
  PullRequest,
  PushRequest,
  ReceivedPullResponse,
  ReceivedPushResponse,
  RegisterDeviceRequest,
  RegisterDeviceResponse,
  TokenRequest,
  TokenResponse,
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
   * Changes the name or who lets people in, of a crawl that is on and that the caller is an admin
   * of. A key that is left out stays as it is. Not part of a sync cycle; the feed brings the change.
   */
  changeCrawlSettings(
    accessToken: string,
    crawlId: string,
    body: CrawlSettingsRequest,
  ): Promise<CrawlSettingsResponse>;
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
