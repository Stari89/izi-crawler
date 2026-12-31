import { apiErrorSchema } from '@izi-crawler/shared';
import { Controller, Get, type INestApplication, type LoggerService, Param } from '@nestjs/common';
import request from 'supertest';
import { Public } from '../src/identity/public.decorator.js';
import { bootTestApp, restoreDbName } from './support/app.js';
import { registeredDevice } from './support/device.js';

const HIDDEN = 'the-thing-that-must-not-leave';

@Public()
@Controller('test-errors')
class ThrowingController {
  @Get('error')
  error(): never {
    throw new Error(`connect failed: ${HIDDEN}`);
  }

  @Get('item/:itemId')
  item(@Param('itemId') itemId: string): never {
    throw new Error(`no item ${itemId.length}`);
  }

  @Get('string')
  string(): never {
    throw HIDDEN;
  }
}

describe('errors the framework raises', () => {
  let app: INestApplication;
  const logged: unknown[][] = [];
  const logger: LoggerService = {
    log: () => undefined,
    warn: () => undefined,
    error: (...args: unknown[]) => void logged.push(args),
  };

  beforeAll(async () => {
    ({ app } = await bootTestApp({ controllers: [ThrowingController] }));
    app.useLogger(logger);
  });
  afterAll(async () => {
    await app.close();
    restoreDbName();
  });
  beforeEach(() => {
    logged.length = 0;
  });

  const http = () => request(app.getHttpServer());

  function expectApiError(res: request.Response, statusCode: number, code: string) {
    expect(res.status).toBe(statusCode);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(apiErrorSchema.parse(res.body)).toMatchObject({ statusCode, code });
    expect(Object.keys(res.body as object).sort()).toEqual(['code', 'message', 'statusCode']);
  }

  it('malformed JSON on an open route is 400 malformed_request, not invalid_request', async () => {
    const res = await http()
      .post('/auth/challenge')
      .set('Content-Type', 'application/json')
      .send('{"deviceId": ');
    expectApiError(res, 400, 'malformed_request');
    expect(res.text).not.toContain('JSON');
    expect(logged).toEqual([]);
  });

  it('malformed JSON on a push is 400 malformed_request, with or without a token', async () => {
    const device = await registeredDevice(app);
    const broken = '{"sentAt": "2026-12-21T10:00:00Z", "actions": [';
    const withToken = await http()
      .post('/sync/push')
      .set('Authorization', `Bearer ${device.token}`)
      .set('Content-Type', 'application/json')
      .send(broken);
    expectApiError(withToken, 400, 'malformed_request');
    const without = await http()
      .post('/sync/push')
      .set('Content-Type', 'application/json')
      .send(broken);
    expectApiError(without, 400, 'malformed_request');
    expect(logged).toEqual([]);
  });

  it('an unknown route is 404 not_found, and says nothing of the address', async () => {
    for (const res of [
      await http().get('/no-such-route'),
      await http().post('/no-such-route').send({ a: 1 }),
      await http().get('/sync/push'),
    ]) {
      expectApiError(res, 404, 'not_found');
      expect(res.text).not.toContain('Cannot');
    }
    expect(logged).toEqual([]);
  });

  it('a body that is too large for a closed route is 413 too, with no token', async () => {
    const res = await http()
      .post('/sync/push')
      .send({ sentAt: 'x'.repeat(200_000), actions: [] });
    expectApiError(res, 413, 'body_too_large');
    expect(logged).toEqual([]);
  });

  it('a body that is too large is 413 body_too_large', async () => {
    const res = await http()
      .post('/auth/challenge')
      .send({ deviceId: 'x'.repeat(200_000) });
    expectApiError(res, 413, 'body_too_large');
    expect(res.body).toMatchObject({ message: 'The request body is too large' });
    expect(logged).toEqual([]);
  });

  it('an unexpected error is 500 internal_error, says nothing, and is logged with its stack', async () => {
    const res = await http().get('/test-errors/error');
    expectApiError(res, 500, 'internal_error');
    expect(res.text).not.toContain(HIDDEN);
    expect(res.text).not.toContain('connect failed');
    expect(logged).toHaveLength(1);
    expect(String(logged[0]![0])).toContain(HIDDEN);
    expect(String(logged[0]![0])).toContain('GET /test-errors/error');
    expect(String(logged[0]![1])).toMatch(
      /^Error: connect failed.*\n\s+at ThrowingController\.error/,
    );
  });

  it("the log names the route's pattern, not the address", async () => {
    const res = await http().get('/test-errors/item/an-id-that-stays-out?and=this');
    expectApiError(res, 500, 'internal_error');
    expect(logged).toHaveLength(1);
    expect(String(logged[0]![0])).toBe('GET /test-errors/item/:itemId: Error: no item 20');
    expect(logged[0]!.join(' ')).not.toContain('an-id-that-stays-out');
  });

  it('a thrown value that is not an error is 500 internal_error and is logged', async () => {
    const res = await http().get('/test-errors/string');
    expectApiError(res, 500, 'internal_error');
    expect(res.text).not.toContain(HIDDEN);
    expect(logged).toHaveLength(1);
    // Not its content: nobody knows what a thrown value holds.
    expect(logged[0]![0]).toBe('GET /test-errors/string: a thrown string');
    expect(logged[0]![1]).toBeUndefined();
  });

  it("an error of ours still goes out as it is: the guard's and the body check's", async () => {
    const closed = await http()
      .post('/sync/pull')
      .send({ person: { after: 0 }, crawls: [] });
    expectApiError(closed, 401, 'token_missing');
    const unreadable = await http().post('/auth/challenge').send({ deviceId: 'not-an-id' });
    expectApiError(unreadable, 400, 'invalid_request');
    expect((unreadable.body as { message: string }).message).toContain('deviceId');
    expect(logged).toEqual([]);
  });
});
