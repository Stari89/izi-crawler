import { randomBytes, randomUUID } from 'node:crypto';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  CHALLENGE_TTL_SECONDS,
  LIVE_CHALLENGES_MAX,
  type ChallengeResponse,
  type TokenRequest,
  type TokenResponse,
  tokenMessage,
} from '@izi-crawler/shared';
import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { apiError } from '../common/api-error.js';
import { Clock } from '../common/clock.js';
import { AuthChallenge } from './auth-challenge.entity.js';
import { Device } from './device.entity.js';
import { verifySignature } from './signature.js';
import { TokenService } from './token.service.js';

const NONCE_BYTES = 32;
const FOREIGN_KEY_VIOLATION = '23503';

function isForeignKeyViolation(error: unknown): boolean {
  const code = (error as { code?: string; driverError?: { code?: string } } | null) ?? {};
  return code.code === FOREIGN_KEY_VIOLATION || code.driverError?.code === FOREIGN_KEY_VIOLATION;
}

const deviceUnknown = () => apiError(404, 'device_unknown', 'No device is registered with this ID');

/** One answer for every failed token request, so a caller cannot tell why it failed. */
function challengeFailed() {
  return apiError(
    401,
    'challenge_failed',
    'The challenge is unknown, used, expired or wrongly signed',
  );
}

@Injectable()
export class AuthService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(TokenService) private readonly tokens: TokenService,
  ) {}

  async challenge(deviceId: string): Promise<ChallengeResponse> {
    if (!(await this.ds.manager.existsBy(Device, { id: deviceId }))) throw deviceUnknown();
    const now = this.clock.now();
    await this.ds.query('DELETE FROM auth_challenges WHERE device_id = $1 AND expires_at <= $2', [
      deviceId,
      now,
    ]);
    const challengeId = randomUUID();
    const nonce = randomBytes(NONCE_BYTES);
    try {
      await this.ds.manager.insert(AuthChallenge, {
        id: challengeId,
        deviceId,
        nonce,
        expiresAt: new Date(now.getTime() + CHALLENGE_TTL_SECONDS * 1000),
      });
    } catch (error) {
      // The device was deleted after the check above.
      if (isForeignKeyViolation(error)) throw deviceUnknown();
      throw error;
    }
    // A device holds a few live challenges at most: the new one pushes out the oldest. The others
    // stay, so that whoever knows a device ID cannot end its sign-in with one request of their own.
    await this.ds.query(
      `DELETE FROM auth_challenges
       WHERE device_id = $1 AND id <> $2 AND id NOT IN (
         SELECT id FROM auth_challenges
         WHERE device_id = $1 AND id <> $2
         ORDER BY expires_at DESC, id DESC
         LIMIT $3
       )`,
      [deviceId, challengeId, LIVE_CHALLENGES_MAX - 1],
    );
    return {
      challengeId,
      nonce: nonce.toString('base64url'),
      expiresInSeconds: CHALLENGE_TTL_SECONDS,
    };
  }

  async token(request: TokenRequest): Promise<TokenResponse> {
    // Taking the challenge and checking it is one statement, so it works once even under a race.
    const [rows] = (await this.ds.query(
      'DELETE FROM auth_challenges WHERE id = $1 AND expires_at > $2 RETURNING device_id, nonce',
      [request.challengeId, this.clock.now()],
    )) as [{ device_id: string; nonce: Buffer }[], number];
    const challenge = rows[0];
    if (!challenge) throw challengeFailed();
    const device = await this.ds.manager.findOneBy(Device, { id: challenge.device_id });
    if (!device) throw challengeFailed();
    const message = tokenMessage({
      challengeId: request.challengeId,
      nonce: challenge.nonce.toString('base64url'),
    });
    if (!verifySignature(message, request.signature, device.publicKey.toString('base64url'))) {
      throw challengeFailed();
    }
    const accessToken = await this.tokens.issue({ personId: device.personId, deviceId: device.id });
    return { accessToken, expiresInSeconds: ACCESS_TOKEN_TTL_SECONDS };
  }
}
