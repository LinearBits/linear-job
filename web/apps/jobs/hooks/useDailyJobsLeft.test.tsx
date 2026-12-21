/**
 * @vitest-environment happy-dom
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearDailyJobLimit,
  noteDailyJobLimitResponse,
} from '@jobs/platform/api/dailyJobLimitSignal';
import { useDailyJobsLeft } from './useDailyJobsLeft';

const billing = vi.hoisted(() => ({ fetchBillingMe: vi.fn() }));
vi.mock('@linearbits/shared/billing/api', () => ({
  fetchBillingMe: billing.fetchBillingMe,
  isBillingMeHidden: (me: { hidden?: boolean }) => me.hidden === true,
}));

describe('useDailyJobsLeft', () => {
  beforeEach(() => {
    billing.fetchBillingMe.mockReset();
    clearDailyJobLimit();
  });

  it('reads the shared jobs allowance', async () => {
    billing.fetchBillingMe.mockResolvedValue({
      limits: { tracked_jobs: 20 },
      balances: { tracked_jobs: 7 },
    });
    const { result } = renderHook(() => useDailyJobsLeft(true));
    await waitFor(() => expect(result.current).toEqual({ left: 7, limit: 20 }));
  });

  it('says none are left once a job was refused, whatever it read before', async () => {
    billing.fetchBillingMe.mockResolvedValue({
      limits: { tracked_jobs: 20 },
      balances: { tracked_jobs: 2 },
    });
    const { result } = renderHook(() => useDailyJobsLeft(true));
    await waitFor(() => expect(result.current?.left).toBe(2));
    act(() => noteDailyJobLimitResponse(402, { key: 'tracked_jobs', error: 'Limit reached' }));
    expect(result.current).toEqual({ left: 0, limit: 20 });
  });

  it.each([
    ['an unlimited plan', { limits: { tracked_jobs: -1 }, balances: { tracked_jobs: -1 } }],
    ['a plan without the meter', { limits: {}, balances: {} }],
    ['billing hidden from the viewer', { hidden: true }],
  ])('shows nothing for %s', async (_name, me) => {
    billing.fetchBillingMe.mockResolvedValue(me);
    const { result } = renderHook(() => useDailyJobsLeft(true));
    await waitFor(() => expect(billing.fetchBillingMe).toHaveBeenCalled());
    await Promise.resolve();
    expect(result.current).toBeNull();
  });

  it('asks nothing for a guest and survives a failed read', async () => {
    renderHook(() => useDailyJobsLeft(false));
    expect(billing.fetchBillingMe).not.toHaveBeenCalled();
    billing.fetchBillingMe.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useDailyJobsLeft(true));
    await waitFor(() => expect(billing.fetchBillingMe).toHaveBeenCalled());
    expect(result.current).toBeNull();
  });
});
