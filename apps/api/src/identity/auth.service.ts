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

  /**
   * A device holds a few live challenges at most: a new one pushes out the oldest. The others
   * stay, so one request of a stranger who knows a device ID does not end its sign-in. Five of
   * them between the device's challenge and its token request still do: only a rate limit on this
   * route closes that (#76).
   *
   * The writes are one statement and no transaction, so a flood of requests for one device holds
   * each connection for one round trip and never waits on a lock. Requests at the same moment do
   * not see each other's new challenge, so a few more than the cap can be left; the next request
   * removes them.
   */
  async challenge(deviceId: string): Promise<ChallengeResponse> {
    if (!(await this.ds.manager.existsBy(Device, { id: deviceId }))) throw deviceUnknown();
    const now = this.clock.now();
    const challengeId = randomUUID();
    const nonce = randomBytes(NONCE_BYTES);
    try {
      // All three parts see the table as it was before the statement: `surplus` leaves the expired
      // rows to `expired`, and cannot see the new row, which is therefore never the one removed.
      await this.ds.query(
        `WITH expired AS (
           DELETE FROM auth_challenges WHERE device_id = $1 AND expires_at <= $2
         ), surplus AS (
           DELETE FROM auth_challenges
           WHERE device_id = $1 AND expires_at > $2 AND id NOT IN (
             SELECT id FROM auth_challenges
             WHERE device_id = $1 AND expires_at > $2
             ORDER BY expires_at DESC, id DESC
             LIMIT $3
           )
         )
         INSERT INTO auth_challenges (id, device_id, nonce, expires_at) VALUES ($4, $1, $5, $6)`,
        [
          deviceId,
          now,
          LIVE_CHALLENGES_MAX - 1,
          challengeId,
          nonce,
          new Date(now.getTime() + CHALLENGE_TTL_SECONDS * 1000),
        ],
      );
    } catch (error) {
      // The device was deleted after the check above.
      if (isForeignKeyViolation(error)) throw deviceUnknown();
      throw error;
    }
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
