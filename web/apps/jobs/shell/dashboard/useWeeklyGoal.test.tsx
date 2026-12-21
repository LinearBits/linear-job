// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));
vi.mock('@jobs/hooks/useJobsPrivateSurface', () => ({
  useJobsPrivateSurface: () => ({ hidden: false }),
}));
vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => ({ push: vi.fn() }) }));
vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({
  updateWeeklyGoal: vi.fn().mockResolvedValue({ ok: true, data: { weeklyGoal: 11 } }),
}));

import { useAdoptAccountGoal, useWeeklyGoal } from './useWeeklyGoal';

describe('useAdoptAccountGoal', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('does not revert a user increment back to the stale fetched account goal', () => {
    localStorage.setItem('linearbits:jobs:ui-prefs:v1', JSON.stringify({ weeklyGoal: 5 }));
    const { result, rerender } = renderHook(
      ({ accountGoal }: { accountGoal?: number }) => {
        useAdoptAccountGoal(accountGoal);
        return useWeeklyGoal();
      },
      { initialProps: { accountGoal: undefined as number | undefined } },
    );

    expect(result.current[0]).toBe(5);
    rerender({ accountGoal: 10 });
    expect(result.current[0]).toBe(10);

    act(() => {
      result.current[1]?.(11);
    });
    expect(result.current[0]).toBe(11);

    rerender({ accountGoal: 10 });
    expect(result.current[0]).toBe(11);
  });
});
