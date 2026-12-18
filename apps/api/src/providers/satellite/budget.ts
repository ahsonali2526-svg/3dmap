import type { ImageryUsage } from '@pk3d/shared';

/**
 * The server's own spending limit for satellite imagery.
 *
 * Every provider bills per tile, and the per-minute rate limit alone lets one
 * signed-in account fetch well over a million tiles a day. This counts every
 * tile request that is about to go to the provider, in three counters kept in
 * Valkey (shared by every API instance, surviving restarts):
 *
 *   per user, per UTC day     one account cannot spend the whole budget
 *   all users, per UTC day    a bad day cannot spend the month
 *   all users, per UTC month  the bill has a ceiling
 *
 * A request beyond any of them is refused before the provider is asked. A
 * limit of 0 is the kill switch: nothing is fetched at all.
 *
 * Counting is conservative: a request is counted when it is sent, whatever
 * the provider answers (some providers bill a revalidation, and an error may
 * be billed too), and it is not given back.
 */
export interface ImageryBudgetLimits {
  perUserPerDay: number;
  perDay: number;
  perMonth: number;
}

export type BudgetScope = 'user_day' | 'day' | 'month';

export type BudgetDecision =
  { allowed: true } | { allowed: false; scope: BudgetScope; retryAfterSeconds: number };

export interface ImageryBudget {
  limits: ImageryBudgetLimits;
  /** Count one tile for this user, or say which limit is spent. */
  take: (userId: string) => Promise<BudgetDecision>;
  usage: () => Promise<ImageryUsage>;
}

/** The few Valkey commands the budget needs (ioredis has them all). */
export interface BudgetStore {
  eval: (script: string, numberOfKeys: number, ...args: (string | number)[]) => Promise<unknown>;
  mget: (...keys: string[]) => Promise<(string | null)[]>;
}

/** Share of a provider's free monthly allowance used as the default monthly budget. */
const FREE_ALLOWANCE_SHARE = 0.9;

/**
 * Limits from the environment; what is not set is derived so that an
 * unattended server stays inside the provider's free allowance:
 * month = 90 % of the free allowance, day = month / 15, user = day / 4.
 */
export function resolveBudgetLimits(
  configured: {
    perUserPerDay?: number | undefined;
    perDay?: number | undefined;
    perMonth?: number | undefined;
  },
  freeTilesPerMonth: number,
): ImageryBudgetLimits {
  const perMonth = configured.perMonth ?? Math.floor(freeTilesPerMonth * FREE_ALLOWANCE_SHARE);
  const perDay = Math.min(configured.perDay ?? Math.ceil(perMonth / 15), perMonth);
  const perUserPerDay = Math.min(configured.perUserPerDay ?? Math.ceil(perDay / 4), perDay);
  return { perUserPerDay, perDay, perMonth };
}

const DAY_SECONDS = 86_400;

/**
 * Atomic: all three counters go up together, or none does.
 * KEYS: user-day, day, month. ARGV: the three limits, then the three lifetimes in seconds.
 * Returns 0 when counted, otherwise the 1-based index of the widest spent limit
 * (the month before the day before the user's share: the most useful thing to say).
 */
const TAKE_SCRIPT = `
for i = 3, 1, -1 do
  local used = tonumber(redis.call('GET', KEYS[i]) or '0')
  if used + 1 > tonumber(ARGV[i]) then return i end
end
for i = 1, 3 do
  if redis.call('INCR', KEYS[i]) == 1 then redis.call('EXPIRE', KEYS[i], tonumber(ARGV[i + 3])) end
end
return 0
`;

const SCOPES: readonly BudgetScope[] = ['user_day', 'day', 'month'];

export function createImageryBudget(options: {
  store: BudgetStore;
  limits: ImageryBudgetLimits;
  /** Key prefix; the provider is part of it, so changing provider starts new counters. */
  namespace: string;
  now?: () => number;
}): ImageryBudget {
  const { store, limits, namespace } = options;
  const now = options.now ?? Date.now;

  function periods(): { day: string; month: string; untilDay: number; untilMonth: number } {
    const date = new Date(now());
    const day = date.toISOString().slice(0, 10);
    const nextDay = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1);
    const nextMonth = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
    return {
      day,
      month: day.slice(0, 7),
      untilDay: Math.max(1, Math.ceil((nextDay - now()) / 1000)),
      untilMonth: Math.max(1, Math.ceil((nextMonth - now()) / 1000)),
    };
  }

  const dayKey = (day: string): string => `${namespace}:day:${day}`;
  const monthKey = (month: string): string => `${namespace}:month:${month}`;

  return {
    limits,
    take: async (userId) => {
      const { day, month, untilDay, untilMonth } = periods();
      const result = await store.eval(
        TAKE_SCRIPT,
        3,
        `${namespace}:user:${userId}:${day}`,
        dayKey(day),
        monthKey(month),
        limits.perUserPerDay,
        limits.perDay,
        limits.perMonth,
        // Kept a day longer than the period, so the figures stay readable just after it ends.
        untilDay + DAY_SECONDS,
        untilDay + DAY_SECONDS,
        untilMonth + DAY_SECONDS,
      );
      const spent = Number(result);
      if (spent === 0) return { allowed: true };
      const scope = SCOPES[spent - 1] ?? 'month';
      return {
        allowed: false,
        scope,
        retryAfterSeconds: scope === 'month' ? untilMonth : untilDay,
      };
    },
    usage: async () => {
      const { day, month } = periods();
      const [usedDay, usedMonth] = await store.mget(dayKey(day), monthKey(month));
      return {
        day: { used: Number(usedDay ?? 0), limit: limits.perDay },
        month: { used: Number(usedMonth ?? 0), limit: limits.perMonth },
        perUserPerDay: limits.perUserPerDay,
      };
    },
  };
}
