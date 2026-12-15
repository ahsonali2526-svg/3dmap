import type * as SentryNamespace from '@sentry/react';
import type { ErrorInfo } from 'react';

type SentryModule = typeof SentryNamespace;

let sentry: SentryModule | null = null;

/**
 * Start browser error reporting, but only when `VITE_SENTRY_DSN` was set at
 * build time. Without it nothing is loaded and nothing is sent.
 *
 * Sentry SDK 11 collects user info, cookies, headers and HTTP bodies unless
 * told otherwise (docs/research/01-frontend.md, B5), so every category is
 * switched off here: reports carry the error, its stack and the page path only.
 * Tracing and session replay are not enabled. `traceLifecycle: 'static'` keeps
 * the wire format compatible with GlitchTip.
 */
export async function initSentry(): Promise<boolean> {
  const dsn = import.meta.env.VITE_SENTRY_DSN;
  if (dsn === undefined || dsn.trim() === '') return false;

  const Sentry = await import('@sentry/react');
  Sentry.init({
    dsn,
    environment: import.meta.env.VITE_SENTRY_ENVIRONMENT ?? import.meta.env.MODE,
    traceLifecycle: 'static',
    tracesSampleRate: 0,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      stackFrameVariables: false,
    },
  });
  sentry = Sentry;
  return true;
}

/** React 19 root error callback (`onUncaughtError` / `onCaughtError`). No-op without Sentry. */
export function reportReactError(error: unknown, errorInfo: ErrorInfo): void {
  sentry?.captureException(error, {
    contexts: { react: { componentStack: errorInfo.componentStack ?? null } },
  });
}

/** Report a handled error (e.g. from a route error boundary). No-op without Sentry. */
export function reportError(error: unknown): void {
  sentry?.captureException(error);
}
