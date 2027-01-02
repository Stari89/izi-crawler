export const NAME_MAX_LENGTH = 40;
export const ACTION_TYPE_MAX_LENGTH = 64;
export const ACTION_DEPENDS_ON_MAX = 10;
export const PUSH_MAX_ACTIONS = 50;
export const PULL_MAX_CRAWLS = 100;
export const FEED_PAGE_SIZE = 200;
export const CHALLENGE_TTL_SECONDS = 60;
/** The challenges of one device that can be live at once: a newer one removes the oldest. */
export const LIVE_CHALLENGES_MAX = 5;
export const ACCESS_TOKEN_TTL_SECONDS = 900;
export const CLOCK_TOLERANCE_SECONDS = 30;
/** An invite code: this many characters of `INVITE_CODE_ALPHABET`. */
export const INVITE_CODE_LENGTH = 6;
/** 32 characters, without `0`, `1`, `I` and `O`: a code is read aloud and typed in a bar. */
export const INVITE_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
/** The wrong invite codes one device may try within `INVITE_MISS_WINDOW_SECONDS`. */
export const INVITE_MISSES_MAX = 10;
export const INVITE_MISS_WINDOW_SECONDS = 600;
/** The requests to join that may wait in one crawl at once. A person has one waiting request. */
export const JOIN_REQUESTS_WAITING_MAX = 20;
/** A place's name: up to this many characters. Venue names run longer than people's. */
export const PLACE_NAME_MAX_LENGTH = 60;
/** The check-ins one crawl takes. It bounds what one changed app can write into a crawl's feed. */
export const CHECK_INS_MAX_PER_CRAWL = 1000;
