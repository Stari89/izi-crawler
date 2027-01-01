import { HttpException } from '@nestjs/common';
import type { ApiErrorCode } from '@izi-crawler/shared';

/** `cause` is for the log only: it never reaches a client. */
export function apiError(
  status: number,
  code: ApiErrorCode,
  message: string,
  cause?: unknown,
): HttpException {
  return new HttpException({ statusCode: status, code, message }, status, { cause });
}
