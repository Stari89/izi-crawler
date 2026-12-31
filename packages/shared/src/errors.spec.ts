import { describe, expect, it } from 'vitest';
import { API_ERROR_CODES, apiErrorSchema } from './index';

describe('apiErrorSchema', () => {
  it('parses an error with each code', () => {
    for (const code of API_ERROR_CODES) {
      expect(apiErrorSchema.safeParse({ statusCode: 400, code, message: 'No' }).success).toBe(true);
    }
  });
  it('refuses an error with no code or an unknown one', () => {
    expect(apiErrorSchema.safeParse({ statusCode: 404, message: 'No' }).success).toBe(false);
    expect(apiErrorSchema.safeParse({ statusCode: 404, code: 'nope', message: 'No' }).success).toBe(
      false,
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
