// @vitest-environment happy-dom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ getApplyPreferences: vi.fn(), updateWeeklyGoal: vi.fn() }));
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));
vi.mock('@jobs/hooks/useJobsPrivateSurface', () => ({
  useJobsPrivateSurface: () => ({ hidden: false }),
}));
vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => ({ push: vi.fn() }) }));
vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({ updateWeeklyGoal: api.updateWeeklyGoal }));
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => ({
  getApplyPreferences: api.getApplyPreferences,
}));

import { useAccountWeeklyGoal } from './useAccountWeeklyGoal';

describe('useAccountWeeklyGoal', () => {
  beforeEach(() => {
    localStorage.clear();
    api.updateWeeklyGoal.mockResolvedValue({ ok: true, data: { weeklyGoal: 15 } });
  });

  it('shows the account goal on a device that has never opened Home', async () => {
    api.getApplyPreferences.mockResolvedValue({ weeklyGoal: 22 });
    const { result } = renderHook(() => useAccountWeeklyGoal());
    await waitFor(() => expect(result.current[0]).toBe(22));
  });

  it('keeps an edit made before the account answers', async () => {
    let answer!: (prefs: { weeklyGoal: number }) => void;
    api.getApplyPreferences.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { result } = renderHook(() => useAccountWeeklyGoal());
    act(() => result.current[1]?.(15));
    await act(async () => answer({ weeklyGoal: 22 }));
    expect(result.current[0]).toBe(15);
    expect(api.updateWeeklyGoal).toHaveBeenCalledWith(15);
  });
});
