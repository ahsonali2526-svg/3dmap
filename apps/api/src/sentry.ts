import * as Sentry from '@sentry/node';
import type { FastifyRequest } from 'fastify';
import type { ApiServerEnv } from './config/env';

export interface ErrorReporter {
  enabled: boolean;
  /** Report an error that produced a 5xx (or happened outside a request). */
  capture: (error: unknown, request?: FastifyRequest) => void;
  /** Flush pending events; call on shutdown. */
  close: (timeoutMs: number) => Promise<void>;
}

const DISABLED: ErrorReporter = {
  enabled: false,
  capture: () => undefined,
  close: () => Promise.resolve(),
};

/**
 * Error reporting to Sentry or GlitchTip. Initialised only when SENTRY_DSN is
 * set; otherwise nothing is loaded into the request path and nothing leaves
 * the server. Errors only: no tracing, and no request data
 * (bodies, cookies, addresses) because no request integration is installed.
 */
export function initErrorReporting(
  env: Pick<ApiServerEnv, 'SENTRY_DSN' | 'SENTRY_ENVIRONMENT' | 'NODE_ENV'>,
  service: string,
): ErrorReporter {
  if (env.SENTRY_DSN === undefined) return DISABLED;

  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV,
    serverName: service,
    tracesSampleRate: 0,
    // We report explicitly from the error handler; no automatic instrumentation
    // of http, pg or ioredis is wanted for error-only reporting.
    enableOpenTelemetrySetup: false,
    defaultIntegrations: false,
    integrations: [
      Sentry.onUncaughtExceptionIntegration({ exitEvenIfOtherHandlersAreRegistered: false }),
      Sentry.onUnhandledRejectionIntegration({ mode: 'warn' }),
      Sentry.linkedErrorsIntegration(),
    ],
  });

  return {
    enabled: true,
    capture: (error, request) => {
      Sentry.withScope((scope) => {
        scope.setTag('service', service);
        if (request !== undefined) {
          scope.setTag('request_id', request.id);
          scope.setTag('route', request.routeOptions.url ?? 'unmatched');
          scope.setTag('method', request.method);
          if (request.auth !== null) scope.setUser({ id: request.auth.user.id });
        }
        Sentry.captureException(error);
      });
    },
    close: async (timeoutMs) => {
      await Sentry.close(timeoutMs);
    },
  };
}
