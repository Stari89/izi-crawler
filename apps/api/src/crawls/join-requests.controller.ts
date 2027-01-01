import {
  type AnswerJoinRequest,
  type AnswerJoinResponse,
  type AskToJoinRequest,
  type AskToJoinResponse,
  answerJoinRequestSchema,
  askToJoinRequestSchema,
} from '@izi-crawler/shared';
import { Body, Controller, Delete, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ZodBody } from '../common/zod-body.pipe.js';
import { CurrentIdentity } from '../identity/current-identity.decorator.js';
import type { Identity } from '../identity/token.service.js';
import { JoinRequestsService } from './join-requests.service.js';

@Controller()
export class JoinRequestsController {
  constructor(@Inject(JoinRequestsService) private readonly requests: JoinRequestsService) {}

  /** Needs a token, like every route: a wrong code is counted against the device. */
  @Post('join-requests')
  @HttpCode(200)
  async ask(
    @CurrentIdentity() identity: Identity,
    @Body(new ZodBody(askToJoinRequestSchema)) body: AskToJoinRequest,
  ): Promise<AskToJoinResponse> {
    return { request: await this.requests.ask(identity, body) };
  }

  @Delete('join-requests/:requestId')
  @HttpCode(204)
  async cancel(
    @CurrentIdentity() identity: Identity,
    @Param('requestId') requestId: string,
  ): Promise<void> {
    await this.requests.cancel(identity, requestId);
  }

  @Post('crawls/:crawlId/join-requests/:requestId/answer')
  @HttpCode(200)
  async answer(
    @CurrentIdentity() identity: Identity,
    @Param('crawlId') crawlId: string,
    @Param('requestId') requestId: string,
    @Body(new ZodBody(answerJoinRequestSchema)) body: AnswerJoinRequest,
  ): Promise<AnswerJoinResponse> {
    await this.requests.answer(identity, crawlId, requestId, body.answer);
    return {};
  }
}
