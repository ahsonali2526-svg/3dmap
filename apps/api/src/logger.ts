import type { LoggerOptions } from 'pino';
import type { ApiServerEnv } from './config/env';

/**
 * Paths removed from every log line. Session cookies and bearer tokens must
 * never reach the log, whatever logs a request or response object.
 */
export const REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'req.headers["set-cookie"]',
  'res.headers["set-cookie"]',
  'headers.cookie',
  'headers.authorization',
  'headers["set-cookie"]',
  '*.password',
  '*.newPassword',
  '*.currentPassword',
  '*.token',
] as const;

export function loggerOptions(
  env: Pick<ApiServerEnv, 'LOG_LEVEL' | 'NODE_ENV'>,
  service: string,
): LoggerOptions {
  return {
    level: env.LOG_LEVEL,
    base: { service },
    redact: { paths: [...REDACT_PATHS], censor: '[redacted]' },
    // Human-readable output for local development only; JSON everywhere else.
    ...(env.NODE_ENV === 'development'
      ? { transport: { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss' } } }
      : {}),
  };
}
