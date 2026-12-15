import { parseApiError, type ApiError, type ApiErrorCode } from '@pk3d/shared/errors';
import type { z } from 'zod';

/**
 * Failures that never reached, or did not come from, our API:
 * - `network_error`: the request did not complete (offline, DNS, CORS, aborted by the network).
 * - `invalid_response`: a 2xx body that does not match the expected schema, or
 *   an error body that is not in the shared error shape and has no mappable status.
 */
export type ClientErrorCode = 'network_error' | 'invalid_response';

export type RequestErrorCode = ApiErrorCode | ClientErrorCode;

/** Every failed API call rejects with this; `code` is what the UI translates. */
export class ApiRequestError extends Error {
  override readonly name = 'ApiRequestError';
  readonly code: RequestErrorCode;
  /** HTTP status, or 0 when there was no response. */
  readonly status: number;
  /** The server's error body, when it sent one in the shared shape. */
  readonly body: ApiError | null;

  constructor(
    code: RequestErrorCode,
    status: number,
    message: string,
    options: { body?: ApiError | null; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.code = code;
    this.status = status;
    this.body = options.body ?? null;
  }
}

export function isApiRequestError(error: unknown): error is ApiRequestError {
  return error instanceof ApiRequestError;
}

/** The code to translate for any thrown value. */
export function errorCodeOf(error: unknown): RequestErrorCode {
  return isApiRequestError(error) ? error.code : 'internal_error';
}

const STATUS_FALLBACK: Readonly<Record<number, ApiErrorCode>> = {
  400: 'bad_request',
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'payload_too_large',
  422: 'validation_failed',
  429: 'rate_limited',
  502: 'upstream_error',
  503: 'upstream_error',
  504: 'upstream_error',
};

/** For error responses that are not in the shared shape (e.g. from a proxy in front of the API). */
function codeForStatus(status: number): RequestErrorCode {
  return STATUS_FALLBACK[status] ?? (status >= 500 ? 'internal_error' : 'invalid_response');
}

export interface ApiRequestOptions<Schema extends z.ZodType> {
  /** Schema of the success body; the result is validated against it, never trusted. */
  schema: Schema;
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** JSON-serialisable request body. */
  body?: unknown;
  /** Query string values; `undefined` entries are left out. */
  query?: Readonly<Record<string, string | number | undefined>>;
  signal?: AbortSignal;
}

function buildUrl(path: string, query: ApiRequestOptions<z.ZodType>['query']): string {
  if (query === undefined) return path;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, String(value));
  }
  const search = params.toString();
  return search === '' ? path : `${path}?${search}`;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text === '') return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * Call our own API (same origin, session cookie included) and validate the
 * response. Rejects with `ApiRequestError` for every failure; aborts are
 * re-thrown unchanged so TanStack Query can recognise cancellation.
 */
export async function apiRequest<Schema extends z.ZodType>(
  path: string,
  options: ApiRequestOptions<Schema>,
): Promise<z.output<Schema>> {
  const { schema, method = 'GET', body, query, signal } = options;
  const headers = new Headers({ Accept: 'application/json' });
  if (body !== undefined) headers.set('Content-Type', 'application/json');

  let response: Response;
  try {
    response = await fetch(buildUrl(path, query), {
      method,
      headers,
      credentials: 'same-origin',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal === undefined ? {} : { signal }),
    });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') throw cause;
    throw new ApiRequestError('network_error', 0, `${method} ${path}: network request failed`, {
      cause,
    });
  }

  const payload = await readJson(response);

  if (!response.ok) {
    const apiError = parseApiError(payload);
    throw new ApiRequestError(
      apiError?.code ?? codeForStatus(response.status),
      response.status,
      apiError?.message ?? `${method} ${path}: HTTP ${response.status}`,
      { body: apiError },
    );
  }

  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    throw new ApiRequestError(
      'invalid_response',
      response.status,
      `${method} ${path}: response did not match the expected shape`,
      { cause: parsed.error },
    );
  }
  return parsed.data;
}
