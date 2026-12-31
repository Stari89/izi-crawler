import { apiErrorSchema } from '@izi-crawler/shared';
import {
  BadRequestException,
  HttpException,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { apiError } from './api-error.js';
import { toApiError } from './api-exception.filter.js';

/** An error as the body parser raises it. */
function parserError(statusCode: number, message: string, expose = true): Error {
  return Object.assign(new Error(message), { statusCode, status: statusCode, expose });
}

describe('toApiError', () => {
  it('leaves an error of ours as it is', () => {
    const { body, unexpected } = toApiError(apiError(404, 'device_unknown', 'No such device'));
    expect(body).toEqual({ statusCode: 404, code: 'device_unknown', message: 'No such device' });
    expect(unexpected).toBe(false);
  });

  it("gives the framework's errors a code for their status, and its own message", () => {
    expect(toApiError(new NotFoundException('Cannot GET /nope'))).toEqual({
      body: { statusCode: 404, code: 'not_found', message: 'Nothing is at this address' },
      unexpected: false,
    });
    expect(toApiError(new PayloadTooLargeException()).body).toMatchObject({
      statusCode: 413,
      code: 'body_too_large',
    });
    expect(toApiError(new BadRequestException('Unexpected token')).body).toEqual({
      statusCode: 400,
      code: 'malformed_request',
      message: 'The request could not be read',
    });
    expect(toApiError(new UnsupportedMediaTypeException()).body).toMatchObject({
      statusCode: 415,
      code: 'malformed_request',
    });
  });

  it("reads the body parser's errors, which are not HttpExceptions", () => {
    expect(toApiError(parserError(400, 'Unexpected token } in JSON')).body).toEqual({
      statusCode: 400,
      code: 'malformed_request',
      message: 'The request could not be read',
    });
    expect(toApiError(parserError(413, 'request entity too large')).body).toMatchObject({
      statusCode: 413,
      code: 'body_too_large',
    });
  });

  it('never gives a 400 of the framework the code that refuses an action', () => {
    for (const error of [new BadRequestException(), parserError(400, 'bad')]) {
      expect(toApiError(error).body.code).not.toBe('invalid_request');
    }
  });

  it('makes anything else a 500 that says nothing, to be logged', () => {
    const quiet = { statusCode: 500, code: 'internal_error' };
    const message = 'Something went wrong on the server';
    for (const thrown of [
      new Error('connect ECONNREFUSED db.internal:5432'),
      new TypeError('x is not a function'),
      'a string',
      null,
      undefined,
      { statusCode: 404, message: 'looks like one, is not' },
      parserError(400, 'not to be shown', false),
      parserError(200, 'not an error status'),
      parserError(404.5, 'not a status'),
    ]) {
      expect(toApiError(thrown)).toEqual({ body: { ...quiet, message }, unexpected: true });
    }
  });

  it('keeps the status of a 5xx of the framework, says nothing, and has it logged', () => {
    expect(toApiError(new ServiceUnavailableException('the pool is empty'))).toEqual({
      body: {
        statusCode: 503,
        code: 'internal_error',
        message: 'Something went wrong on the server',
      },
      unexpected: true,
    });
  });

  it('does not trust a body that only looks like ours', () => {
    // The status in the body is not the status of the answer.
    const lying = new HttpException({ statusCode: 200, code: 'not_admin', message: 'x' }, 500);
    expect(toApiError(lying).body).toMatchObject({ statusCode: 500, code: 'internal_error' });
    const unknownCode = new HttpException({ statusCode: 400, code: 'nope', message: 'x' }, 400);
    expect(toApiError(unknownCode).body).toMatchObject({ code: 'malformed_request' });
  });

  it('always answers in the shape of apiErrorSchema', () => {
    for (const thrown of [new Error('x'), new NotFoundException(), parserError(413, 'big'), 7]) {
      expect(apiErrorSchema.safeParse(toApiError(thrown).body).success).toBe(true);
    }
  });
});
