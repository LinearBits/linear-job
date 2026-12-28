/**
 * @vitest-environment happy-dom
 */
import { createElement, type ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import {
  clearDailyJobLimit,
  dailyJobLimit,
  noteDailyJobLimitResponse,
  useDailyJobLimit,
} from './dailyJobLimitSignal';

const REFUSAL = {
  error: 'You have added or applied to 20 jobs today, the most your plan allows.',
  reason: 'usage_limit_reached',
  key: 'tracked_jobs',
  min_plan: 'pro',
  resets_at: '2026-12-22T00:00:00Z',
};

let runtime = createTestRuntime();
const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(RuntimeProvider, { runtime, children });

afterEach(() => {
  clearDailyJobLimit(runtime);
  runtime = createTestRuntime();
});

describe('daily job limit signal', () => {
  it('records only the daily job limit refusal', () => {
    const { result } = renderHook(() => useDailyJobLimit(), { wrapper });
    act(() => {
      noteDailyJobLimitResponse(402, { error: 'not enough apply credits' });
      noteDailyJobLimitResponse(402, { ...REFUSAL, key: 'job_applies' });
      noteDailyJobLimitResponse(429, REFUSAL);
      noteDailyJobLimitResponse(402, null);
    });
    expect(result.current).toBeNull();
    expect(dailyJobLimit(runtime)).toBeNull();

    act(() => {
      noteDailyJobLimitResponse(402, REFUSAL);
    });
    expect(result.current).toEqual({
      message: REFUSAL.error,
      upgradable: true,
      resetsAt: REFUSAL.resets_at,
    });
    expect(dailyJobLimit(runtime)).toEqual(result.current);
  });

  it('offers no upgrade when no plan allows more', () => {
    const { result } = renderHook(() => useDailyJobLimit(), { wrapper });
    act(() => {
      noteDailyJobLimitResponse(402, { ...REFUSAL, min_plan: undefined });
    });
    expect(result.current?.upgradable).toBe(false);
  });

  it('reads detail-only RFC 7807 Problem refusals', () => {
    const { result } = renderHook(() => useDailyJobLimit(), { wrapper });
    const { error: _error, ...withoutError } = REFUSAL;
    act(() => {
      noteDailyJobLimitResponse(402, { ...withoutError, detail: REFUSAL.error });
    });
    expect(result.current).toEqual({
      message: REFUSAL.error,
      upgradable: true,
      resetsAt: REFUSAL.resets_at,
    });
  });
});
