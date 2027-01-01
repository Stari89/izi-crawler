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
