import { pino, type Logger } from 'pino';
import type { WorkerProcessEnv } from './config';

export type WorkerLogger = Logger;

export function createLogger(
  env: Pick<WorkerProcessEnv, 'LOG_LEVEL' | 'NODE_ENV'>,
  service: string,
): WorkerLogger {
  return pino({
    level: env.LOG_LEVEL,
    base: { service },
    // Jobs may log provider requests later; credentials must never reach the log.
    redact: {
      paths: ['*.password', '*.token', '*.apiKey', 'headers.authorization', 'headers.cookie'],
      censor: '[redacted]',
    },
    // Human-readable output for local development only; JSON everywhere else.
    ...(env.NODE_ENV === 'development'
      ? { transport: { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss' } } }
      : {}),
  });
}
