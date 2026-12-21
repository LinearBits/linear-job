import { afterEach, describe, expect, it } from 'vitest';
import {
  clearDailyJobLimit,
  dailyJobLimit,
  noteDailyJobLimitResponse,
} from './dailyJobLimitSignal';

const REFUSAL = {
  error: 'You have added or applied to 20 jobs today, the most your plan allows.',
  reason: 'usage_limit_reached',
  key: 'tracked_jobs',
  min_plan: 'pro',
  resets_at: '2026-12-22T00:00:00Z',
};

afterEach(clearDailyJobLimit);

describe('daily job limit signal', () => {
  it('records only the daily job limit refusal', () => {
    noteDailyJobLimitResponse(402, { error: 'not enough apply credits' });
    noteDailyJobLimitResponse(402, { ...REFUSAL, key: 'job_applies' });
    noteDailyJobLimitResponse(429, REFUSAL);
    noteDailyJobLimitResponse(402, null);
    expect(dailyJobLimit()).toBeNull();

    noteDailyJobLimitResponse(402, REFUSAL);
    expect(dailyJobLimit()).toEqual({
      message: REFUSAL.error,
      upgradable: true,
      resetsAt: REFUSAL.resets_at,
    });
  });

  it('offers no upgrade when no plan allows more', () => {
    noteDailyJobLimitResponse(402, { ...REFUSAL, min_plan: undefined });
    expect(dailyJobLimit()?.upgradable).toBe(false);
  });
});
