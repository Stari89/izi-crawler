import { HttpException } from '@nestjs/common';
import type { Clock } from '../common/clock.js';
import { TokenService } from './token.service.js';

class FakeClock {
  constructor(private current: Date) {}
  now(): Date {
    return new Date(this.current);
  }
  advance(seconds: number): void {
    this.current = new Date(this.current.getTime() + seconds * 1000);
  }
}

const identity = {
  personId: '019b4000-0000-7000-8000-000000000001',
  deviceId: '019b4000-0000-7000-8000-000000000002',
};

function makeService(secret: string, clock: FakeClock): TokenService {
  const config = { get: () => secret } as unknown as ConstructorParameters<typeof TokenService>[0];
  return new TokenService(config, clock as unknown as Clock);
}

async function codeOf(promise: Promise<unknown>): Promise<{ status: number; code: string }> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(HttpException);
    const http = error as HttpException;
    return { status: http.getStatus(), code: (http.getResponse() as { code: string }).code };
  }
  throw new Error('expected the promise to reject');
}

function base64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

describe('TokenService', () => {
  let clock: FakeClock;
  let tokens: TokenService;

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-12-21T12:00:00Z'));
    tokens = makeService('x'.repeat(32), clock);
  });

  it('a token verifies to its identity', async () => {
    const token = await tokens.issue(identity);
    expect(await tokens.verify(token)).toEqual(identity);
  });

  it('a token is expired after 15 minutes', async () => {
    const token = await tokens.issue(identity);
    clock.advance(14 * 60 + 59);
    expect(await tokens.verify(token)).toEqual(identity);
    clock.advance(2);
    expect(await codeOf(tokens.verify(token))).toEqual({ status: 401, code: 'token_expired' });
  });

  it('a token signed with another secret is token_invalid', async () => {
    const other = makeService('y'.repeat(32), clock);
    const token = await other.issue(identity);
    expect(await codeOf(tokens.verify(token))).toEqual({ status: 401, code: 'token_invalid' });
  });

  it('a token with alg none is token_invalid', async () => {
    const iat = Math.floor(clock.now().getTime() / 1000);
    const header = base64urlJson({ alg: 'none', typ: 'JWT' });
    const claims = base64urlJson({
      sub: identity.personId,
      did: identity.deviceId,
      iat,
      exp: iat + 900,
    });
    const token = `${header}.${claims}.`;
    expect(await codeOf(tokens.verify(token))).toEqual({ status: 401, code: 'token_invalid' });
  });

  it('a malformed token is token_invalid', async () => {
    expect(await codeOf(tokens.verify('not-a-token'))).toEqual({
      status: 401,
      code: 'token_invalid',
    });
  });
});
