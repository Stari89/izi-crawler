import { challengeResponseSchema, tokenMessage, tokenResponseSchema } from '@izi-crawler/shared';
import { Controller, Get, type INestApplication } from '@nestjs/common';
import { SignJWT } from 'jose';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { CurrentIdentity } from '../src/identity/current-identity.decorator.js';
import type { Identity } from '../src/identity/token.service.js';
import { type FakeClock, bootTestApp, restoreDbName } from './support/app.js';
import { makeDevice, register, registeredDevice, type TestDevice } from './support/device.js';

// A closed route for these tests until the real ones exist. `CurrentIdentity` is imported
// statically: it reads a plain request property, so the copy from before bootTestApp's
// vi.resetModules() works with the app's guard.
@Controller()
class ProbeController {
  @Get('probe')
  probe(@CurrentIdentity() identity: Identity): Identity {
    return identity;
  }
}

describe('POST /auth/challenge, POST /auth/token and the guard', () => {
  let app: INestApplication;
  let ds: DataSource;
  let clock: FakeClock;

  beforeAll(async () => {
    ({ app, ds, clock } = await bootTestApp({ controllers: [ProbeController] }));
  });
  afterAll(async () => {
    await app.close();
    restoreDbName();
  });
  beforeEach(async () => {
    await ds.query('TRUNCATE persons CASCADE');
  });

  const askChallenge = (deviceId: string) =>
    request(app.getHttpServer()).post('/auth/challenge').send({ deviceId });

  const askToken = (body: { challengeId: string; signature: string }) =>
    request(app.getHttpServer()).post('/auth/token').send(body);

  const probe = (authorization?: string) => {
    const req = request(app.getHttpServer()).get('/probe');
    return authorization === undefined ? req : req.set('Authorization', authorization);
  };

  async function registered(): Promise<TestDevice> {
    const device = makeDevice();
    expect((await register(app, device)).status).toBe(201);
    return device;
  }

  async function challengeFor(device: TestDevice): Promise<{ challengeId: string; nonce: string }> {
    const res = await askChallenge(device.deviceId);
    expect(res.status).toBe(200);
    return challengeResponseSchema.parse(res.body);
  }

  const signed = (device: TestDevice, challenge: { challengeId: string; nonce: string }) => ({
    challengeId: challenge.challengeId,
    signature: device.sign(tokenMessage(challenge)),
  });

  const challengeCount = async (deviceId: string): Promise<number> => {
    const rows: { n: string }[] = await ds.query(
      'SELECT count(*) AS n FROM auth_challenges WHERE device_id = $1',
      [deviceId],
    );
    return Number(rows[0]!.n);
  };

  it('a signed challenge gives a token that opens a closed route', async () => {
    const device = await registered();
    const res = await askChallenge(device.deviceId);
    expect(res.status).toBe(200);
    const challenge = challengeResponseSchema.parse(res.body);
    expect(challenge.expiresInSeconds).toBe(60);
    expect(challenge.nonce).toHaveLength(43);
    const stored: { expires_at: Date }[] = await ds.query(
      'SELECT expires_at FROM auth_challenges WHERE id = $1',
      [challenge.challengeId],
    );
    expect(stored[0]!.expires_at.getTime()).toBe(clock.now().getTime() + 60_000);

    const tokenRes = await askToken(signed(device, challenge));
    expect(tokenRes.status).toBe(200);
    const token = tokenResponseSchema.parse(tokenRes.body);
    expect(token.expiresInSeconds).toBe(900);

    const opened = await probe(`Bearer ${token.accessToken}`);
    expect(opened.status).toBe(200);
    expect(opened.body).toEqual({ personId: device.personId, deviceId: device.deviceId });
  });

  it('a challenge for an unknown device is 404 device_unknown', async () => {
    const res = await askChallenge(makeDevice().deviceId);
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ statusCode: 404, code: 'device_unknown' });
  });

  it('a challenge is refused after 60 seconds', async () => {
    const device = await registered();
    const late = await challengeFor(device);
    clock.advance(61);
    const refused = await askToken(signed(device, late));
    expect(refused.status).toBe(401);
    expect(refused.body).toMatchObject({ statusCode: 401, code: 'challenge_failed' });

    const inTime = await challengeFor(device);
    clock.advance(59);
    expect((await askToken(signed(device, inTime))).status).toBe(200);
  });

  it('a challenge works once', async () => {
    const device = await registered();
    const body = signed(device, await challengeFor(device));
    expect((await askToken(body)).status).toBe(200);
    const again = await askToken(body);
    expect(again.status).toBe(401);
    expect(again.body).toMatchObject({ code: 'challenge_failed' });
  });

  it('two token requests for one challenge at the same moment give one token', async () => {
    const device = await registered();
    const body = signed(device, await challengeFor(device));
    const results = await Promise.all([askToken(body), askToken(body)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    const refused = results.find((r) => r.status === 401)!;
    expect(refused.body).toMatchObject({ code: 'challenge_failed' });
  });

  it("a challenge signed by another device's key is 401, and the challenge is used", async () => {
    const device = await registered();
    const other = await registered();
    const challenge = await challengeFor(device);
    const res = await askToken(signed(other, challenge));
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: 'challenge_failed' });
    const retry = await askToken(signed(device, challenge));
    expect(retry.status).toBe(401);
    expect(retry.body).toMatchObject({ code: 'challenge_failed' });
  });

  it('a signature over another nonce is 401', async () => {
    const device = await registered();
    const challenge = await challengeFor(device);
    const second = await challengeFor(device);
    const res = await askToken(
      signed(device, { challengeId: challenge.challengeId, nonce: second.nonce }),
    );
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: 'challenge_failed' });
  });

  it('a token request for an unknown challenge is 401 challenge_failed', async () => {
    const device = await registered();
    const res = await askToken(
      signed(device, { challengeId: crypto.randomUUID(), nonce: 'n'.repeat(43) }),
    );
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: 'challenge_failed' });
  });

  it("asking for a challenge deletes that device's expired ones", async () => {
    const device = await registered();
    const other = await registered();
    await challengeFor(device);
    await challengeFor(device);
    await challengeFor(other);
    clock.advance(61);
    await challengeFor(device);
    expect(await challengeCount(device.deviceId)).toBe(1);
    expect(await challengeCount(other.deviceId)).toBe(1);
  });

  it('a closed route with no token is 401 token_missing', async () => {
    const res = await probe();
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ statusCode: 401, code: 'token_missing' });
  });

  it('a closed route with another scheme is 401 token_missing', async () => {
    const device = await registeredDevice(app);
    const res = await probe(`Basic ${device.token}`);
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: 'token_missing' });
  });

  it('a closed route with a forged token is 401 token_invalid', async () => {
    const device = await registeredDevice(app);
    const iat = Math.floor(clock.now().getTime() / 1000);
    const forged = await new SignJWT({ did: device.deviceId })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(device.personId)
      .setIssuedAt(iat)
      .setExpirationTime(iat + 900)
      .sign(new TextEncoder().encode('y'.repeat(32)));
    const res = await probe(`Bearer ${forged}`);
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: 'token_invalid' });
  });

  it('a closed route with an expired token is 401 token_expired', async () => {
    const device = await registeredDevice(app);
    clock.advance(899);
    expect((await probe(`Bearer ${device.token}`)).status).toBe(200);
    clock.advance(2);
    const res = await probe(`Bearer ${device.token}`);
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: 'token_expired' });
  });

  it('a closed route with a token whose device was deleted is 401 token_invalid', async () => {
    const device = await registeredDevice(app);
    await ds.query('DELETE FROM devices WHERE id = $1', [device.deviceId]);
    const res = await probe(`Bearer ${device.token}`);
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: 'token_invalid' });
  });

  it('GET /health needs no token', async () => {
    const res = await request(app.getHttpServer()).get('/health');
    expect(res.status).toBe(200);
  });
});
