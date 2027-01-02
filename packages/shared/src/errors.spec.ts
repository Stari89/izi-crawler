import { describe, expect, it } from 'vitest';
import { API_ERROR_CODES, apiErrorSchema } from './index';

describe('apiErrorSchema', () => {
  it('parses an error with a code', () => {
    const error = { statusCode: 404, code: 'not_found', message: 'No' };
    expect(apiErrorSchema.parse(error)).toEqual(error);
  });
  it('refuses an error with no code or an unknown one', () => {
    expect(apiErrorSchema.safeParse({ statusCode: 404, message: 'No' }).success).toBe(false);
    expect(apiErrorSchema.safeParse({ statusCode: 404, code: 'nope', message: 'No' }).success).toBe(
      false,
    );
  });
  it('parses try_again, at either of its statuses', () => {
    for (const statusCode of [409, 503]) {
      const error = { statusCode, code: 'try_again', message: 'Later' };
      expect(apiErrorSchema.parse(error)).toEqual(error);
    }
  });
  it('has the codes of invites and crawl settings', () => {
    expect(API_ERROR_CODES).toEqual(
      expect.arrayContaining(['invite_not_found', 'too_many_tries', 'crawl_ended']),
    );
  });
  it('has the codes of undoing a check-in and changing a venue', () => {
    expect(API_ERROR_CODES).toEqual(
      expect.arrayContaining(['check_in_gone', 'not_yours', 'place_taken', 'too_many_changes']),
    );
  });
  it('has the codes of removing a member and of admins', () => {
    expect(API_ERROR_CODES).toEqual(
      expect.arrayContaining(['target_is_admin', 'only_admin', 'member_gone']),
    );
  });
  it('has the codes for errors the framework raises', () => {
    expect(API_ERROR_CODES).toEqual(
      expect.arrayContaining([
        'malformed_request',
        'not_found',
        'body_too_large',
        'internal_error',
      ]),
    );
  });
});
