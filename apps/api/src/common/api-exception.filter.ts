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

const INNER_ERRORS_MAX = 5;
const LOG_LINE_MAX = 2000;

function describe(error: unknown, depth: number): string {
  if (!(error instanceof Error)) {
    // Not its content: nobody knows what a thrown value holds.
    if (typeof error === 'object' && error !== null) {
      return `a thrown object with the keys ${Object.keys(error).slice(0, 10).join(', ')}`;
    }
    return `a thrown ${typeof error}`;
  }
  const { code, constraint, table, column, query, errors, cause } = error as Error & {
    code?: unknown;
    constraint?: unknown;
    table?: unknown;
    column?: unknown;
    query?: unknown;
    errors?: unknown;
  };
  const name = String(error.name);
  const parts = [error.message ? `${name}: ${error.message}` : name];
  if (typeof code === 'string' || typeof code === 'number') parts.push(`code ${code}`);
  if (typeof table === 'string') parts.push(`table ${table}`);
  if (typeof column === 'string') parts.push(`column ${column}`);
  if (typeof constraint === 'string') parts.push(`constraint ${constraint}`);
  if (typeof query === 'string') parts.push(`query: ${query}`);
  if (depth < 2) {
    const inner = [...(Array.isArray(errors) ? (errors as unknown[]) : []), cause]
      .filter((one) => one instanceof Error)
      .slice(0, INNER_ERRORS_MAX);
    for (const one of inner) parts.push(`from (${describe(one, depth + 1)})`);
  }
  return parts.join('; ');
}

/**
 * What an operator needs of an error, on one line of a bounded length: its name, message and
 * code, the database's table, column and constraint, the SQL text, and the same of the errors
 * inside it. Never a query's parameters or the database's `detail` (it quotes the row), and
 * never the content of a thrown value that is not an error: they can hold people's data. It
 * never throws.
 */
export function describeError(error: unknown): string {
  try {
    const line = describe(error, 0);
    return line.length > LOG_LINE_MAX ? `${line.slice(0, LOG_LINE_MAX)}…` : line;
  } catch {
    return 'an error that could not be described';
  }
}

/** The method and the route's pattern, not the address: an address can hold IDs. */
function describeRequest(request: unknown): string {
  const { method, route } = (request ?? {}) as { method?: unknown; route?: { path?: unknown } };
  const path = typeof route?.path === 'string' ? route.path : '(no route)';
  return `${typeof method === 'string' ? method : '?'} ${path}`;
}

/**
 * An error leaves the API as `{ statusCode, code, message }` with a code from
 * `API_ERROR_CODES`: ours unchanged, the framework's (malformed JSON, an unknown route, a body
 * that is too large) with a code for its status, and an unexpected one as a 500 that says nothing
 * of what went wrong. The unexpected ones are logged here, with the request and their stack.
 *
 * Not covered: what Node's HTTP server answers itself before the framework sees the request (a
 * broken request line, headers that are too large). And it answers HTTP only: the WebSocket
 * gateway needs its own filter.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('ApiExceptionFilter');

  constructor(@Inject(HttpAdapterHost) private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const { body, unexpected } = toApiError(exception);
    const http = host.switchToHttp();
    if (unexpected) {
      this.logger.error(
        `${describeRequest(http.getRequest())}: ${describeError(exception)}`,
        exception instanceof Error ? exception.stack : undefined,
      );
    }
    const { httpAdapter } = this.adapterHost;
    const response: unknown = http.getResponse();
    if (httpAdapter.isHeadersSent(response)) {
      httpAdapter.end(response);
      return;
    }
    httpAdapter.reply(response, body, body.statusCode);
  }
}
