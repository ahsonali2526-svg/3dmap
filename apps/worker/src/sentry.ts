import * as Sentry from '@sentry/node';
import type { WorkerProcessEnv } from './config';

export interface ErrorReporter {
  enabled: boolean;
  /** Report a failed job or a process-level error. */
  capture: (error: unknown, tags?: Record<string, string>) => void;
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
 * set; otherwise nothing leaves the server. Errors only: no tracing and no
 * automatic instrumentation.
 */
export function initErrorReporting(
  env: Pick<WorkerProcessEnv, 'SENTRY_DSN' | 'SENTRY_ENVIRONMENT' | 'NODE_ENV'>,
  service: string,
): ErrorReporter {
  if (env.SENTRY_DSN === undefined) return DISABLED;

  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV,
    serverName: service,
    tracesSampleRate: 0,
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
    capture: (error, tags) => {
      Sentry.withScope((scope) => {
        scope.setTag('service', service);
        for (const [key, value] of Object.entries(tags ?? {})) scope.setTag(key, value);
        Sentry.captureException(error);
      });
    },
    close: async (timeoutMs) => {
      await Sentry.close(timeoutMs);
    },
  };
}
