import {
  type ChallengeRequest,
  type ChallengeResponse,
  type TokenRequest,
  type TokenResponse,
  challengeRequestSchema,
  tokenRequestSchema,
} from '@izi-crawler/shared';
import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { ZodBody } from '../common/zod-body.pipe.js';
import { AuthService } from './auth.service.js';
import { Public } from './public.decorator.js';

@Public()
@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Post('challenge')
  @HttpCode(200)
  challenge(
    @Body(new ZodBody(challengeRequestSchema)) body: ChallengeRequest,
  ): Promise<ChallengeResponse> {
    return this.auth.challenge(body.deviceId);
  }

  @Post('token')
  @HttpCode(200)
  token(@Body(new ZodBody(tokenRequestSchema)) body: TokenRequest): Promise<TokenResponse> {
    return this.auth.token(body);
  }
}
