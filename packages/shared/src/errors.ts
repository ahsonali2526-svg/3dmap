import { z } from 'zod';
import {
  featureDisabledReasonSchema,
  featureIdSchema,
  type FeatureDisabledReason,
  type FeatureId,
} from './features';

/**
 * Every error body the API returns has this shape, whatever the status code.
 * `code` is stable and machine-readable; `message` is English text for logs and
 * developers (the UI translates from `code`).
 */
export const API_ERROR_CODES = [
  'bad_request',
  'validation_failed',
  'unauthenticated',
  'forbidden',
  'not_found',
  'conflict',
  'payload_too_large',
  'rate_limited',
  'feature_disabled',
  'upstream_error',
  'internal_error',
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export const apiErrorCodeSchema = z.enum(API_ERROR_CODES);

/** HTTP status sent with each error code. */
export const API_ERROR_STATUS = {
  bad_request: 400,
  validation_failed: 422,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  payload_too_large: 413,
  rate_limited: 429,
  feature_disabled: 503,
  upstream_error: 502,
  internal_error: 500,
} as const satisfies Record<ApiErrorCode, number>;

/** One invalid field of a request (`code: "validation_failed"`). */
export const apiErrorIssueSchema = z.object({
  /** Dotted path to the field, e.g. `"body.email"`. Empty for the whole input. */
  path: z.string(),
  message: z.string(),
});

export type ApiErrorIssue = z.infer<typeof apiErrorIssueSchema>;

export const apiErrorSchema = z.object({
  code: apiErrorCodeSchema,
  message: z.string(),
  /** Id of the request, also written to the server log and the audit log. */
  requestId: z.string().optional(),
  /** Present with `validation_failed`. */
  issues: z.array(apiErrorIssueSchema).optional(),
  /** Present with `feature_disabled`: which feature needs a key. */
  feature: featureIdSchema.optional(),
  /** Present with `feature_disabled`: why the feature is off (for example `missing_key`). */
  reason: featureDisabledReasonSchema.optional(),
});

export type ApiError = z.infer<typeof apiErrorSchema>;

export function apiError(
  code: ApiErrorCode,
  message: string,
  extra: Partial<Omit<ApiError, 'code' | 'message'>> = {},
): ApiError {
  return { code, message, ...extra };
}

/** Body of the 503 sent when a feature's key is missing. */
export function featureDisabledError(
  feature: FeatureId,
  requestId?: string,
  reason?: FeatureDisabledReason,
): ApiError {
  return apiError('feature_disabled', `Feature "${feature}" is not enabled on this server.`, {
    feature,
    ...(reason === undefined ? {} : { reason }),
    ...(requestId === undefined ? {} : { requestId }),
  });
}

/** Narrow an unknown response body (e.g. `await response.json()`) to an `ApiError`. */
export function parseApiError(body: unknown): ApiError | null {
  const result = apiErrorSchema.safeParse(body);
  return result.success ? result.data : null;
}
