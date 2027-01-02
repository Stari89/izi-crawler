import { z } from 'zod';

export const API_ERROR_CODES = [
  'invalid_request',
  'signature_invalid',
  'challenge_failed',
  'token_missing',
  'token_invalid',
  'token_expired',
  'not_admin',
  'device_unknown',
  'crawl_not_found',
  'device_exists',
  'person_exists',
  // No crawl that is on has this invite code: a wrong code, or a crawl that has ended.
  'invite_not_found',
  // 429: the device tried too many wrong invite codes. It may try again when the window has passed.
  'too_many_tries',
  // 409: the call is only for a crawl that is on.
  'crawl_ended',
  // 409: asking to join needs a name first.
  'name_required',
  // 409: the person is a member of a crawl that is on.
  'already_in_crawl',
  // 409: the person waits to be let into another crawl, and cancels that first.
  'request_open',
  // 409: the crawl has as many waiting requests as it may have.
  'requests_full',
  // 409: the request does not wait any more: it was answered or cancelled. The first answer counted.
  'request_gone',
  // 403: an admin cannot be removed, by another admin or by themselves.
  'target_is_admin',
  // 409: the crawl's only admin cannot stop being one.
  'only_admin',
  // 409: the person is not a member of the crawl (any more), so cannot be made an admin.
  'member_gone',
  // 409: the check-in is not there (any more): it was undone, or the crawl never had it.
  'check_in_gone',
  // 403: only whoever made the check-in (for a change of venue: the stop's first), or an admin, may.
  'not_yours',
  // 409: another crawl has a place with this ID.
  'place_taken',
  // 409: the crawl's venues were changed as often as a crawl takes.
  'too_many_changes',
  // 409 from a call on one crawl, 503 from the push and from deleting a person's data.
  'try_again',
  // What the API answers when the framework, not our own code, raised the error.
  'malformed_request',
  'not_found',
  'body_too_large',
  'internal_error',
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export const apiErrorSchema = z.object({
  statusCode: z.number().int(),
  code: z.enum(API_ERROR_CODES),
  message: z.string(),
});
export type ApiError = z.infer<typeof apiErrorSchema>;
