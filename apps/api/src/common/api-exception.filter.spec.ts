import { apiErrorSchema } from '@izi-crawler/shared';
import {
  BadRequestException,
  type ArgumentsHost,
  HttpException,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { apiError } from './api-error.js';
import { ApiExceptionFilter, describeError, toApiError } from './api-exception.filter.js';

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
    expect(toApiError(new PayloadTooLargeException('request entity too large')).body).toEqual({
      statusCode: 413,
      code: 'body_too_large',
      message: 'The request body is too large',
    });
    expect(toApiError(new BadRequestException('Unexpected token')).body).toEqual({
      statusCode: 400,
      code: 'malformed_request',
      message: 'The request could not be read',
    });
    expect(toApiError(new UnsupportedMediaTypeException('unsupported charset')).body).toEqual({
      statusCode: 415,
      code: 'malformed_request',
      message: 'The request could not be read',
    });
  });

  it("reads the body parser's errors, which are not HttpExceptions", () => {
    expect(toApiError(parserError(400, 'Unexpected token } in JSON')).body).toEqual({
      statusCode: 400,
      code: 'malformed_request',
      message: 'The request could not be read',
    });
    expect(toApiError(parserError(413, 'request entity too large')).body).toEqual({
      statusCode: 413,
      code: 'body_too_large',
      message: 'The request body is too large',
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

  it('has a 5xx of ours logged, and leaves it as it is', () => {
    // No code of ours is for a 5xx today; the rule holds for the day one is.
    const ours = new HttpException(
      { statusCode: 503, code: 'internal_error', message: 'Later' },
      503,
    );
    expect(toApiError(ours)).toEqual({
      body: { statusCode: 503, code: 'internal_error', message: 'Later' },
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

describe('describeError', () => {
  it('gives the name, the message and the code, and the errors inside', () => {
    const refused = Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:5432'), {
      code: 'ECONNREFUSED',
    });
    const many = new AggregateError([refused], '');
    Object.assign(many, { code: 'ECONNREFUSED' });
    expect(describeError(many)).toBe(
      'AggregateError; code ECONNREFUSED; from (Error: connect ECONNREFUSED 10.0.0.1:5432; code ECONNREFUSED)',
    );
    expect(describeError(new Error('outer', { cause: new TypeError('inner') }))).toBe(
      'Error: outer; from (TypeError: inner)',
    );
  });

  it("gives a failed query's text and where it failed, never its parameters or the row", () => {
    // As TypeORM makes it: the driver's fields are copied onto the error, which also keeps the
    // driver's error.
    const driver = {
      code: '23514',
      detail: 'Failing row contains (1, a-name-that-stays-out).',
      table: 'persons',
      column: 'name',
      constraint: 'persons_name_length',
    };
    const failed = Object.assign(new Error('violates check constraint'), {
      name: 'QueryFailedError',
      query: 'INSERT INTO persons (id, name) VALUES ($1, $2)',
      parameters: ['1', 'a-name-that-stays-out'],
      driverError: Object.assign(new Error('violates check constraint'), driver),
      ...driver,
    });
    expect(describeError(failed)).toBe(
      'QueryFailedError: violates check constraint; code 23514; table persons; column name; ' +
        'constraint persons_name_length; query: INSERT INTO persons (id, name) VALUES ($1, $2)',
    );
  });

  it('says only what kind of value a thrown non-error was', () => {
    expect(describeError('a-secret')).toBe('a thrown string');
    expect(describeError(undefined)).toBe('a thrown undefined');
    expect(describeError(null)).toBe('a thrown object');
    expect(describeError({ parameters: ['a-secret'], config: { authorization: 'x' } })).toBe(
      'a thrown object with the keys parameters, config',
    );
    const wide = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`key${i}`, i]));
    expect(describeError(wide).length).toBeLessThan(200);
  });

  it('stops at errors that hold each other, at five inside one, and at 2000 characters', () => {
    const a = new Error('a');
    const b = new Error('b', { cause: a });
    a.cause = b;
    expect(describeError(a)).toBe('Error: a; from (Error: b; from (Error: a))');
    const many = new AggregateError(
      Array.from({ length: 50 }, (_, i) => new Error(`inner ${i}`)),
      'many',
    );
    expect(describeError(many)).toContain('inner 4');
    expect(describeError(many)).not.toContain('inner 5');
    expect(describeError(new Error('x'.repeat(5000)))).toHaveLength(2001);
  });

  it('never throws', () => {
    const getter = new Error('x');
    Object.defineProperty(getter, 'code', {
      get() {
        throw new Error('no');
      },
    });
    const symbol = new Error('x');
    Object.defineProperty(symbol, 'name', { value: Symbol('odd') });
    for (const odd of [getter, symbol]) {
      expect(typeof describeError(odd)).toBe('string');
    }
  });
});

describe('ApiExceptionFilter', () => {
  function setUp(opts: { headersSent?: boolean; request?: unknown } = {}) {
    const response = { the: 'response' };
    const httpAdapter = {
      isHeadersSent: vi.fn(() => opts.headersSent ?? false),
      reply: vi.fn(),
      end: vi.fn(),
    };
    const host = {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () =>
          opts.request ?? { method: 'POST', route: { path: '/crawls/:crawlId/end' } },
      }),
    } as unknown as ArgumentsHost;
    const filter = new ApiExceptionFilter({ httpAdapter } as never);
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    return { filter, host, httpAdapter, response, error };
  }
  afterEach(() => vi.restoreAllMocks());

  it('answers with the body and its status, and logs nothing for an expected error', () => {
    const { filter, host, httpAdapter, response, error } = setUp();
    filter.catch(new NotFoundException('Cannot GET /x'), host);
    expect(httpAdapter.reply).toHaveBeenCalledExactlyOnceWith(
      response,
      { statusCode: 404, code: 'not_found', message: 'Nothing is at this address' },
      404,
    );
    expect(httpAdapter.end).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('logs an unexpected error once, with the method, the route pattern and the stack', () => {
    const { filter, host, httpAdapter, error } = setUp();
    const thrown = new Error('the pool is empty');
    filter.catch(thrown, host);
    expect(error).toHaveBeenCalledExactlyOnceWith(
      'POST /crawls/:crawlId/end: Error: the pool is empty',
      thrown.stack,
    );
    expect(httpAdapter.reply.mock.calls[0]![2]).toBe(500);
  });

  it('logs an error with no route, and a thrown value with no stack', () => {
    const { filter, host, error } = setUp({ request: { method: 'GET', url: '/secret?token=1' } });
    filter.catch('boom', host);
    expect(error).toHaveBeenCalledExactlyOnceWith('GET (no route): a thrown string', undefined);
  });

  it('only ends the answer when its headers have gone out', () => {
    const { filter, host, httpAdapter, response, error } = setUp({ headersSent: true });
    filter.catch(new Error('late'), host);
    expect(httpAdapter.reply).not.toHaveBeenCalled();
    expect(httpAdapter.end).toHaveBeenCalledExactlyOnceWith(response);
    expect(error).toHaveBeenCalledTimes(1);
  });
});
