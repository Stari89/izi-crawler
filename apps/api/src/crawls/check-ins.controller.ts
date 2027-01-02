import {
  type ChangeVenueRequest,
  type ChangeVenueResponse,
  type UndoCheckInResponse,
  changeVenueRequestSchema,
} from '@izi-crawler/shared';
import { Body, Controller, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ZodBody } from '../common/zod-body.pipe.js';
import { CurrentIdentity } from '../identity/current-identity.decorator.js';
import type { Identity } from '../identity/token.service.js';
import { CheckInChanges } from './check-in-changes.js';

/**
 * The calls on a check-in that was made. Checking in itself is an outbox action
 * (`CheckInHandler`): it works with no connection, and these need one.
 */
@Controller('crawls')
export class CheckInsController {
  constructor(@Inject(CheckInChanges) private readonly changes: CheckInChanges) {}

  @Post(':crawlId/check-ins/:checkInId/undo')
  @HttpCode(200)
  async undo(
    @CurrentIdentity() identity: Identity,
    @Param('crawlId') crawlId: string,
    @Param('checkInId') checkInId: string,
  ): Promise<UndoCheckInResponse> {
    await this.changes.undo(identity, crawlId, checkInId);
    return {};
  }

  @Post(':crawlId/check-ins/:checkInId/change-venue')
  @HttpCode(200)
  async changeVenue(
    @CurrentIdentity() identity: Identity,
    @Param('crawlId') crawlId: string,
    @Param('checkInId') checkInId: string,
    @Body(new ZodBody(changeVenueRequestSchema)) body: ChangeVenueRequest,
  ): Promise<ChangeVenueResponse> {
    await this.changes.changeVenue(identity, crawlId, checkInId, body.place);
    return {};
  }
}
