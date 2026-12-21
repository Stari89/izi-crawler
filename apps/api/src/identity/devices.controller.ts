import {
  type RegisterDeviceRequest,
  type RegisterDeviceResponse,
  registerDeviceRequestSchema,
} from '@izi-crawler/shared';
import { Body, Controller, HttpStatus, Inject, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ZodBody } from '../common/zod-body.pipe.js';
import { IdentityService } from './identity.service.js';
import { Public } from './public.decorator.js';

@Public()
@Controller('devices')
export class DevicesController {
  constructor(@Inject(IdentityService) private readonly identity: IdentityService) {}

  @Post()
  async register(
    @Body(new ZodBody(registerDeviceRequestSchema)) body: RegisterDeviceRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<RegisterDeviceResponse> {
    const { created, deviceId, personId } = await this.identity.register(body);
    res.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return { deviceId, personId };
  }
}
