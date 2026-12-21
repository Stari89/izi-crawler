import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Request } from 'express';
import { DataSource } from 'typeorm';
import { apiError } from '../common/api-error.js';
import { IDENTITY_PROPERTY, type RequestWithIdentity } from './current-identity.decorator.js';
import { Device } from './device.entity.js';
import { IS_PUBLIC } from './public.decorator.js';
import { TokenService } from './token.service.js';

const BEARER = /^Bearer +(\S+) *$/i;

/** Closes every route not marked @Public(): it needs a valid access token of a device that exists. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(TokenService) private readonly tokens: TokenService,
    @InjectDataSource() private readonly ds: DataSource,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<Request & RequestWithIdentity>();
    const match = BEARER.exec(request.headers.authorization ?? '');
    if (!match) throw apiError(401, 'token_missing', 'This route needs a Bearer access token');

    const { deviceId } = await this.tokens.verify(match[1]!);
    // The person comes from the device row, and a deleted device's token stops at once.
    const device = await this.ds.manager.findOneBy(Device, { id: deviceId });
    if (!device) throw apiError(401, 'token_invalid', 'The access token is not valid');
    request[IDENTITY_PROPERTY] = { personId: device.personId, deviceId: device.id };
    return true;
  }
}
