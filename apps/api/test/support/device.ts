import { type KeyObject, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { registrationMessage, tokenMessage } from '@izi-crawler/shared';
import type { INestApplication } from '@nestjs/common';
import request, { type Response } from 'supertest';

export type TestDevice = {
  deviceId: string;
  personId: string;
  publicKey: string;
  sign(message: string): string;
};

/** UUID version 7: 48 bits of Unix milliseconds, version 7, variant 10, random rest. */
export function uuidV7(): string {
  const ms = BigInt(Date.now());
  const bytes = randomBytes(16);
  for (let i = 0; i < 6; i++) bytes[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn);
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const h = bytes.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** A device with a fresh Ed25519 key pair, made at run time. */
export function makeDevice(): TestDevice {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return {
    deviceId: uuidV7(),
    personId: uuidV7(),
    publicKey: publicKey.export({ format: 'jwk' }).x!,
    sign: (message) => signWith(privateKey, message),
  };
}

function signWith(privateKey: KeyObject, message: string): string {
  return sign(null, Buffer.from(message, 'utf8'), privateKey).toString('base64url');
}

/** Registers the device with a correct signature; `overrides` replaces fields of the body. */
export async function register(
  app: INestApplication,
  device: TestDevice,
  overrides: Record<string, unknown> = {},
): Promise<Response> {
  const body = {
    deviceId: device.deviceId,
    personId: device.personId,
    publicKey: device.publicKey,
    signature: device.sign(registrationMessage(device)),
    ...overrides,
  };
  return request(app.getHttpServer()).post('/devices').send(body);
}

/** Asks for a challenge, signs it with the device's key and returns the access token. */
export async function signIn(app: INestApplication, device: TestDevice): Promise<string> {
  const challenge = await request(app.getHttpServer())
    .post('/auth/challenge')
    .send({ deviceId: device.deviceId });
  if (challenge.status !== 200) {
    throw new Error(`POST /auth/challenge: ${challenge.status} ${JSON.stringify(challenge.body)}`);
  }
  const { challengeId, nonce } = challenge.body as { challengeId: string; nonce: string };
  const token = await request(app.getHttpServer())
    .post('/auth/token')
    .send({ challengeId, signature: device.sign(tokenMessage({ challengeId, nonce })) });
  if (token.status !== 200) {
    throw new Error(`POST /auth/token: ${token.status} ${JSON.stringify(token.body)}`);
  }
  return (token.body as { accessToken: string }).accessToken;
}

/** A new device, registered and signed in. */
export async function registeredDevice(
  app: INestApplication,
): Promise<TestDevice & { token: string }> {
  const device = makeDevice();
  const res = await register(app, device);
  if (res.status !== 201) {
    throw new Error(`POST /devices: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return { ...device, token: await signIn(app, device) };
}
