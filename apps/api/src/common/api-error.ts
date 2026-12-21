import { HttpException } from '@nestjs/common';
import type { ApiErrorCode } from '@izi-crawler/shared';

export function apiError(status: number, code: ApiErrorCode, message: string): HttpException {
  return new HttpException({ statusCode: status, code, message }, status);
}
