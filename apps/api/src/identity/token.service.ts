import { ACCESS_TOKEN_TTL_SECONDS } from '@izi-crawler/shared';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SignJWT, errors, jwtVerify } from 'jose';
import { z } from 'zod';
import { apiError } from '../common/api-error.js';
import { Clock } from '../common/clock.js';
import type { Env } from '../config/env.schema.js';

export type Identity = { personId: string; deviceId: string };

const ALGORITHM = 'HS256';

const claimsSchema = z.object({ sub: z.uuid(), did: z.uuid() });

/** Makes and checks the short-lived access tokens: HS256 JWTs, timed by the injectable clock. */
@Injectable()
export class TokenService {
  private readonly key: Uint8Array;

  constructor(
    @Inject(ConfigService) config: ConfigService<Env, true>,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    this.key = new TextEncoder().encode(config.get('AUTH_TOKEN_SECRET', { infer: true }));
  }

  async issue(identity: Identity): Promise<string> {
    const iat = Math.floor(this.clock.now().getTime() / 1000);
    return new SignJWT({ did: identity.deviceId })
      .setProtectedHeader({ alg: ALGORITHM, typ: 'JWT' })
      .setSubject(identity.personId)
      .setIssuedAt(iat)
      .setExpirationTime(iat + ACCESS_TOKEN_TTL_SECONDS)
      .sign(this.key);
  }

  /** The identity in a valid token; throws 401 token_expired or token_invalid otherwise. */
  async verify(token: string): Promise<Identity> {
    let payload: unknown;
    try {
      ({ payload } = await jwtVerify(token, this.key, {
        algorithms: [ALGORITHM],
        currentDate: this.clock.now(),
      }));
    } catch (error) {
      if (error instanceof errors.JWTExpired) {
        throw apiError(401, 'token_expired', 'The access token has expired');
      }
      throw invalid();
    }
    const claims = claimsSchema.safeParse(payload);
    if (!claims.success) throw invalid();
    return { personId: claims.data.sub, deviceId: claims.data.did };
  }
}

function invalid() {
  return apiError(401, 'token_invalid', 'The access token is not valid');
}
