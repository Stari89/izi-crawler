import { type ExecutionContext, createParamDecorator } from '@nestjs/common';
import type { Identity } from './token.service.js';

/** The request property the guard puts the caller's identity on. */
export const IDENTITY_PROPERTY = 'identity';

export type RequestWithIdentity = { [IDENTITY_PROPERTY]?: Identity };

/** The identity the guard put on the request: the person and device the token belongs to. */
export const CurrentIdentity: () => ParameterDecorator = createParamDecorator(
  (_data: unknown, context: ExecutionContext): Identity | undefined =>
    context.switchToHttp().getRequest<RequestWithIdentity>()[IDENTITY_PROPERTY],
);
