import {
  API_ERROR_STATUS,
  type ApiError,
  type ApiErrorCode,
  type ApiErrorIssue,
  type FeatureDisabledReason,
  type FeatureId,
} from '@pk3d/shared';

/**
 * An error the API answers deliberately. The error handler turns it into the
 * uniform body from @pk3d/shared (`{ code, message, requestId, ... }`).
 * Anything that is not an `AppError` is treated as a bug and answered with a
 * generic 500 whose details stay in the server log.
 */
export class AppError extends Error {
  readonly code: ApiErrorCode;
  readonly statusCode: number;
  readonly issues: readonly ApiErrorIssue[] | undefined;
  readonly feature: FeatureId | undefined;
  readonly reason: FeatureDisabledReason | undefined;

  constructor(
    code: ApiErrorCode,
    message: string,
    extra: {
      issues?: readonly ApiErrorIssue[];
      feature?: FeatureId;
      reason?: FeatureDisabledReason;
      cause?: unknown;
    } = {},
  ) {
    super(message, extra.cause === undefined ? undefined : { cause: extra.cause });
    this.name = 'AppError';
    this.code = code;
    this.statusCode = API_ERROR_STATUS[code];
    this.issues = extra.issues;
    this.feature = extra.feature;
    this.reason = extra.reason;
  }

  toBody(requestId: string): ApiError {
    return {
      code: this.code,
      message: this.message,
      requestId,
      ...(this.issues === undefined ? {} : { issues: [...this.issues] }),
      ...(this.feature === undefined ? {} : { feature: this.feature }),
      ...(this.reason === undefined ? {} : { reason: this.reason }),
    };
  }
}

export const unauthenticated = (message = 'Sign in to continue.') =>
  new AppError('unauthenticated', message);

export const forbidden = (message = 'You do not have permission to do this.') =>
  new AppError('forbidden', message);

export const notFound = (message = 'Not found.') => new AppError('not_found', message);

export const conflict = (message: string) => new AppError('conflict', message);

export const badRequest = (message: string) => new AppError('bad_request', message);

export const featureDisabled = (feature: FeatureId, reason?: FeatureDisabledReason) =>
  new AppError('feature_disabled', `Feature "${feature}" is not enabled on this server.`, {
    feature,
    ...(reason === undefined ? {} : { reason }),
  });

export const upstreamError = (message: string, cause?: unknown) =>
  new AppError('upstream_error', message, cause === undefined ? {} : { cause });

const STATUS_TO_CODE: Readonly<Record<number, ApiErrorCode>> = {
  400: 'bad_request',
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'payload_too_large',
  422: 'validation_failed',
  429: 'rate_limited',
  502: 'upstream_error',
  503: 'feature_disabled',
};

/** The error code for an HTTP status raised by Fastify or a plugin. */
export function codeForStatus(status: number): ApiErrorCode {
  const exact = STATUS_TO_CODE[status];
  // 503 from a plugin is not "feature disabled"; only AppError carries that meaning.
  if (exact !== undefined && status !== 503) return exact;
  return status >= 400 && status < 500 ? 'bad_request' : 'internal_error';
}
