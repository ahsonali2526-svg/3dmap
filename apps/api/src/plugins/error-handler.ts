import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
} from 'fastify-type-provider-zod';
import type { ApiError, ApiErrorIssue } from '@pk3d/shared';
import { AppError, codeForStatus } from '../errors';

export interface ErrorHandlerOptions {
  /** Called for every error answered with a 5xx (wired to Sentry when configured). */
  reportError: (error: unknown, request: FastifyRequest) => void;
}

function statusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const status = (error as { statusCode?: unknown }).statusCode;
  return typeof status === 'number' && status >= 400 && status <= 599 ? status : undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Request failed.';
}

function send(reply: FastifyReply, status: number, body: ApiError): FastifyReply {
  return reply.status(status).type('application/json; charset=utf-8').send(body);
}

/**
 * Every error leaves the API in the one shape from @pk3d/shared:
 * `{ code, message, requestId, issues?, feature? }`.
 * 5xx bodies never carry internal details; those go to the log (and Sentry).
 */
export function registerErrorHandling(app: FastifyInstance, options: ErrorHandlerOptions): void {
  app.setNotFoundHandler((request, reply) =>
    send(reply, 404, {
      code: 'not_found',
      message: `No route for ${request.method} ${request.url.split('?')[0] ?? ''}.`,
      requestId: request.id,
    }),
  );

  app.setErrorHandler((error: unknown, request, reply) => {
    const requestId = request.id;

    if (error instanceof AppError) {
      if (error.statusCode >= 500) {
        request.log.error({ err: error }, 'request failed');
        options.reportError(error, request);
      }
      return send(reply, error.statusCode, error.toBody(requestId));
    }

    if (hasZodFastifySchemaValidationErrors(error)) {
      const where = error.validationContext ?? 'request';
      const issues: ApiErrorIssue[] = error.validation.map((issue) => {
        const pointer = issue.instancePath.replace(/^\//, '').replaceAll('/', '.');
        return {
          path: pointer === '' ? where : `${where}.${pointer}`,
          message: issue.message ?? 'Invalid value.',
        };
      });
      return send(reply, 422, {
        code: 'validation_failed',
        message: `Invalid ${where}.`,
        requestId,
        issues,
      });
    }

    if (isResponseSerializationError(error)) {
      // Our own response did not match its declared schema: a bug, not a client error.
      request.log.error({ err: error }, 'response did not match its schema');
      options.reportError(error, request);
      return send(reply, 500, {
        code: 'internal_error',
        message: 'Internal server error.',
        requestId,
      });
    }

    const status = statusOf(error);
    if (status !== undefined && status < 500) {
      // Raised by Fastify or a plugin (malformed JSON, body too large, rate limit...).
      const code = codeForStatus(status);
      const fastifyCode = (error as FastifyError).code;
      const message = fastifyCode === 'FST_ERR_VALIDATION' ? 'Invalid request.' : messageOf(error);
      return send(reply, status, { code, message, requestId });
    }

    request.log.error({ err: error }, 'unhandled error');
    options.reportError(error, request);
    return send(reply, 500, {
      code: 'internal_error',
      message: 'Internal server error.',
      requestId,
    });
  });
}
