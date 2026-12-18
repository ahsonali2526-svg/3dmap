import { describe, expect, it } from 'vitest';
import { createImageryBudget, resolveBudgetLimits, type BudgetStore } from './budget';

/**
 * The counting itself (an atomic script in Valkey) is tested against a real
 * Valkey in test/map.integration.test.ts. Here: the limits, and what the
 * budget asks of the store.
 */
describe('resolveBudgetLimits', () => {
  it('stays inside the free allowance when nothing is configured', () => {
    expect(resolveBudgetLimits({}, 100_000)).toEqual({
      perMonth: 90_000,
      perDay: 6_000,
      perUserPerDay: 1_500,
    });
    const esri = resolveBudgetLimits({}, 2_000_000);
    expect(esri.perMonth).toBe(1_800_000);
    // One account, scripted at the per-minute limit for a day, would fetch
    // about 1.7 million tiles; its daily share is a small part of that.
    expect(esri.perUserPerDay).toBeLessThan(40_000);
  });

  it('takes configured values, and never lets a narrower limit exceed a wider one', () => {
    expect(resolveBudgetLimits({ perMonth: 1_000 }, 2_000_000)).toEqual({
      perMonth: 1_000,
      perDay: 67,
      perUserPerDay: 17,
    });
    expect(resolveBudgetLimits({ perMonth: 100, perDay: 5_000, perUserPerDay: 9_000 }, 1)).toEqual({
      perMonth: 100,
      perDay: 100,
      perUserPerDay: 100,
    });
  });

  it('0 switches everything off', () => {
    expect(resolveBudgetLimits({ perMonth: 0 }, 2_000_000)).toEqual({
      perMonth: 0,
      perDay: 0,
      perUserPerDay: 0,
    });
  });
});

describe('createImageryBudget', () => {
  const limits = { perUserPerDay: 3, perDay: 5, perMonth: 100 };
  // 2026-12-31 23:59:30 UTC: thirty seconds before the day and the month end.
  const now = (): number => Date.UTC(2026, 11, 31, 23, 59, 30);

  function budgetWith(result: number) {
    const calls: (string | number)[][] = [];
    const store: BudgetStore = {
      eval: (_script, _keys, ...args) => {
        calls.push(args);
        return Promise.resolve(result);
      },
      mget: (...keys) => {
        calls.push(keys);
        return Promise.resolve(['4', null]);
      },
    };
    return { calls, budget: createImageryBudget({ store, limits, namespace: 'ns', now }) };
  }

  it('counts per user and UTC day, per day and per month, with lifetimes that outlast the period', async () => {
    const { calls, budget } = budgetWith(0);
    expect(await budget.take('user-1')).toEqual({ allowed: true });
    expect(calls[0]).toEqual([
      'ns:user:user-1:2026-12-31',
      'ns:day:2026-12-31',
      'ns:month:2026-12',
      3,
      5,
      100,
      30 + 86_400,
      30 + 86_400,
      30 + 86_400,
    ]);
  });

  it.each([
    [1, 'user_day', 30],
    [2, 'day', 30],
    [3, 'month', 30],
  ] as const)('names the spent limit (%i) and when to come back', async (result, scope, retry) => {
    const { budget } = budgetWith(result);
    expect(await budget.take('u')).toEqual({ allowed: false, scope, retryAfterSeconds: retry });
  });

  it('reports usage against the limits; a counter that does not exist yet is 0', async () => {
    const { budget } = budgetWith(0);
    expect(await budget.usage()).toEqual({
      day: { used: 4, limit: 5 },
      month: { used: 0, limit: 100 },
      perUserPerDay: 3,
    });
  });
});
