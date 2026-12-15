import { createHash } from 'node:crypto';
import type { Valkey } from '../../valkey';

/** Length of the window in which failed attempts against one account are counted. */
export const ACCOUNT_ATTEMPT_WINDOW_MS = 15 * 60_000;

export interface AttemptVerdict {
  allowed: boolean;
  /** True for exactly one attempt per window: the first one that was refused. */
  firstBlocked: boolean;
  /** Seconds until the window ends (at least 1). Meaningful when `allowed` is false. */
  retryAfterSeconds: number;
}

export interface AttemptThrottle {
  /**
   * Count one attempt against `subject` and say whether it may proceed.
   * Called BEFORE the credential check, so a blocked attempt learns nothing,
   * not even whether the password would have been right.
   */
  attempt: (subject: string) => Promise<AttemptVerdict>;
  /** Forget the attempts against `subject` (it just proved it knows the password). */
  clear: (subject: string) => Promise<void>;
}

export interface AttemptThrottleOptions {
  valkey: Valkey;
  /** Key namespace, e.g. `signin`; one counter per namespace and subject. */
  scope: string;
  /** Attempts allowed per window before `attempt` answers `allowed: false`. */
  max: number;
  windowMs?: number;
}

/**
 * A per-account guess limit, on top of the per-address limit: at most `max`
 * unsuccessful attempts against one account in a fixed window, wherever they
 * come from. It is what slows a guesser who spreads attempts over many
 * addresses. Counters live in Valkey, so every API instance shares them and
 * they survive a restart.
 *
 * The subject (an email address or account id) is hashed into the key, so
 * Valkey never holds a list of the addresses people tried. Unknown addresses
 * are counted exactly like real ones; the answer reveals nothing about which
 * accounts exist.
 */
export function createAttemptThrottle(options: AttemptThrottleOptions): AttemptThrottle {
  const { valkey, scope, max } = options;
  const windowMs = options.windowMs ?? ACCOUNT_ATTEMPT_WINDOW_MS;

  const keyOf = (subject: string): string =>
    `pk3d:attempts:${scope}:${createHash('sha256').update(subject).digest('hex').slice(0, 40)}`;

  return {
    attempt: async (subject) => {
      const key = keyOf(subject);
      // One round trip, atomically: count, start the window on the first
      // attempt only (NX: later attempts never extend it), read what is left.
      const results = await valkey.multi().incr(key).pexpire(key, windowMs, 'NX').pttl(key).exec();
      if (results === null) throw new Error('attempt counter transaction was discarded');
      const failed = results.find(([error]) => error !== null);
      if (failed !== undefined) throw failed[0] ?? new Error('attempt counter failed');
      const count = Number(results[0]?.[1]);
      const ttlMs = Number(results[2]?.[1]);
      if (!Number.isFinite(count)) throw new Error('attempt counter returned no count');
      return {
        allowed: count <= max,
        firstBlocked: count === max + 1,
        retryAfterSeconds: Math.max(1, Math.ceil((ttlMs > 0 ? ttlMs : windowMs) / 1000)),
      };
    },
    clear: async (subject) => {
      await valkey.del(keyOf(subject));
    },
  };
}
