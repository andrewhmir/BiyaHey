/**
 * The Worker's error contract.
 *
 * The body shape is the existing BFF contract — `{ error: { code, message } }`
 * — so a PWA screen does not branch on which service answered. Codes reused
 * from the BFF keep their meaning (INVALID_BODY, UNKNOWN_SOURCE, ROUTER_*);
 * platform-only failures add their own codes and statuses below.
 */
import type { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AppEnv } from './env.js';

/** Body of every API error response. */
export interface ApiErrorBody {
  error: { code: string; message: string; retryAfterSeconds?: number };
}

/** An error with an HTTP status and a stable machine code. */
export class ApiError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: string;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    status: ContentfulStatusCode,
    code: string,
    message: string,
    retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }

  /** 400: the body does not match the route contract. */
  static invalidBody(message: string): ApiError {
    return new ApiError(400, 'INVALID_BODY', message);
  }

  /** 401: a manage token or API key did not authenticate. */
  static unauthorized(message = 'Not authorized'): ApiError {
    return new ApiError(401, 'UNAUTHORIZED', message);
  }

  /** 403: authenticated but not allowed (role, Turnstile, blocklist). */
  static forbidden(message = 'Forbidden', code = 'FORBIDDEN'): ApiError {
    return new ApiError(403, code, message);
  }

  /** 404: the resource does not exist or is not visible to this caller. */
  static notFound(message = 'Not found', code = 'NOT_FOUND'): ApiError {
    return new ApiError(404, code, message);
  }

  /** 409: the submission is withdrawn, rejected or otherwise closed. */
  static conflict(message: string, code = 'SUBMISSION_CLOSED'): ApiError {
    return new ApiError(409, code, message);
  }

  /** 429: a quota or rate limit was hit; the client should retry later. */
  static rateLimited(retryAfterSeconds: number, message = 'Too many requests'): ApiError {
    return new ApiError(429, 'RATE_LIMITED', message, retryAfterSeconds);
  }
}

/** Build the documented error body. */
export function errorBody(
  code: string,
  message: string,
  retryAfterSeconds?: number,
): ApiErrorBody {
  const error: ApiErrorBody['error'] = { code, message };
  if (retryAfterSeconds !== undefined) {
    error.retryAfterSeconds = retryAfterSeconds;
  }
  return { error };
}

/**
 * Install the not-found and error handlers on the app.
 *
 * Unknown `/api/*` paths get the documented envelope. An {@link ApiError} is
 * answered as-is; anything else is logged and becomes an opaque 500 so
 * internals never leak to a client.
 */
export function registerErrorHandler(app: Hono<AppEnv>): void {
  app.notFound((c) => c.json(errorBody('NOT_FOUND', 'Unknown API route'), 404));

  app.onError((error, c) => {
    if (error instanceof ApiError) {
      if (error.retryAfterSeconds !== undefined) {
        c.header('Retry-After', String(error.retryAfterSeconds));
      }
      return c.json(
        errorBody(error.code, error.message, error.retryAfterSeconds),
        error.status,
      );
    }
    console.error('unhandled worker error', error);
    return c.json(errorBody('INTERNAL_ERROR', 'Unexpected server error'), 500);
  });
}
