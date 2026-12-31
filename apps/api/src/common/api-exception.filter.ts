import { type ApiError, type ApiErrorCode, apiErrorSchema } from '@izi-crawler/shared';
import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Inject,
  Logger,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';

/** One fixed message for each code: what the framework or an error said never reaches a client. */
const MESSAGES = {
  malformed_request: 'The request could not be read',
  not_found: 'Nothing is at this address',
  body_too_large: 'The request body is too large',
  internal_error: 'Something went wrong on the server',
} as const satisfies Partial<Record<ApiErrorCode, string>>;

function answer(statusCode: number, code: keyof typeof MESSAGES): ApiError {
  return { statusCode, code, message: MESSAGES[code] };
}

/**
 * The status of an error that is not ours: Nest's own exceptions (an unknown route), and the
 * errors of the body parser, which are not `HttpException`s but say they may be shown (`expose`).
 * Anything else is unexpected.
 */
function frameworkStatus(exception: unknown): number | null {
  if (exception instanceof HttpException) return exception.getStatus();
  if (typeof exception !== 'object' || exception === null) return null;
  const { statusCode, expose } = exception as { statusCode?: unknown; expose?: unknown };
  return expose === true && typeof statusCode === 'number' ? statusCode : null;
}

/** The body for an error, and whether it is unexpected: then it must be logged. */
export function toApiError(exception: unknown): { body: ApiError; unexpected: boolean } {
  if (exception instanceof HttpException) {
    // Made by `apiError`: it goes out as it is.
    const own = apiErrorSchema.safeParse(exception.getResponse());
    if (own.success && own.data.statusCode === exception.getStatus()) {
      return { body: own.data, unexpected: own.data.statusCode >= 500 };
    }
  }
  const status = frameworkStatus(exception);
  if (status === null || !Number.isInteger(status) || status < 400 || status > 599) {
    return { body: answer(500, 'internal_error'), unexpected: true };
  }
  if (status >= 500) return { body: answer(status, 'internal_error'), unexpected: true };
  if (status === 404) return { body: answer(404, 'not_found'), unexpected: false };
  if (status === 413) return { body: answer(413, 'body_too_large'), unexpected: false };
  return { body: answer(status, 'malformed_request'), unexpected: false };
}

/**
 * Every error leaves the API as `{ statusCode, code, message }` with a code from
 * `API_ERROR_CODES`: ours unchanged, the framework's (malformed JSON, an unknown route, a body
 * that is too large) with a code for its status, and an unexpected one as a 500 that says nothing
 * of what went wrong. The unexpected ones are logged here, with their stack.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('ApiExceptionFilter');

  constructor(@Inject(HttpAdapterHost) private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const { body, unexpected } = toApiError(exception);
    if (unexpected) {
      if (exception instanceof Error)
        this.logger.error(exception.message || exception.name, exception.stack);
      else this.logger.error(`A non-error was thrown: ${String(exception)}`);
    }
    const { httpAdapter } = this.adapterHost;
    const response: unknown = host.switchToHttp().getResponse();
    if (httpAdapter.isHeadersSent(response)) {
      httpAdapter.end(response);
      return;
    }
    httpAdapter.reply(response, body, body.statusCode);
  }
}
