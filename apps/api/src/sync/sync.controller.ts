import {
  type PullRequest,
  type PullResponse,
  type PushRequest,
  type PushResponse,
  pullRequestSchema,
  pushRequestSchema,
} from '@izi-crawler/shared';
import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { ZodBody } from '../common/zod-body.pipe.js';
import { CurrentIdentity } from '../identity/current-identity.decorator.js';
import type { Identity } from '../identity/token.service.js';
import { SyncService } from './sync.service.js';

@Controller('sync')
export class SyncController {
  constructor(@Inject(SyncService) private readonly sync: SyncService) {}

  @Post('push')
  @HttpCode(200)
  push(
    @CurrentIdentity() identity: Identity,
    @Body(new ZodBody(pushRequestSchema)) body: PushRequest,
  ): Promise<PushResponse> {
    return this.sync.push(identity, body);
  }

  @Post('pull')
  @HttpCode(200)
  pull(
    @CurrentIdentity() identity: Identity,
    @Body(new ZodBody(pullRequestSchema)) body: PullRequest,
  ): Promise<PullResponse> {
    return this.sync.pull(identity, body);
  }
}
