import {
  type LookUpInviteRequest,
  type LookUpInviteResponse,
  lookUpInviteRequestSchema,
} from '@izi-crawler/shared';
import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { ZodBody } from '../common/zod-body.pipe.js';
import { CurrentIdentity } from '../identity/current-identity.decorator.js';
import type { Identity } from '../identity/token.service.js';
import { InvitesService } from './invites.service.js';

@Controller('invites')
export class InvitesController {
  constructor(@Inject(InvitesService) private readonly invites: InvitesService) {}

  /** Needs a token, like every route: a wrong code is counted against the device. */
  @Post('lookup')
  @HttpCode(200)
  lookUp(
    @CurrentIdentity() identity: Identity,
    @Body(new ZodBody(lookUpInviteRequestSchema)) body: LookUpInviteRequest,
  ): Promise<LookUpInviteResponse> {
    return this.invites.lookUp(identity, body.code);
  }
}
