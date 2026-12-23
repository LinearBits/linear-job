/**
 * @vitest-environment happy-dom
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';

const fetchAccess = vi.hoisted(() => vi.fn());
const ent = vi.hoisted(() => ({ ai: false }));
const upgrade = vi.hoisted(() => ({ open: vi.fn() }));

vi.mock('@jobs/platform/api/platformClient', () => ({ platformFetch: fetchAccess }));
vi.mock('@/platform/session/authContext', () => ({
  useAuthOptional: () => ({ userId: 'member-1', isAnonymous: false }),
}));
vi.mock('@linearbits/shared/billing/EntitlementsProvider', () => ({
  useOptionalEntitlements: () => ({ can: (key: string) => key === 'ai_resume' && ent.ai }),
}));
vi.mock('@/store/billing/premiumUpgradeContext', () => ({
  useOptionalPremiumUpgrade: () => upgrade,
}));

import { resetAiResumeAccessCache, useAiResumeAccess } from './useAiResumeAccess';

let runtime = createTestRuntime();
const wrapper = ({ children }: { children: ReactNode }) => (
  <RuntimeProvider runtime={runtime}>{children}</RuntimeProvider>
);

beforeEach(() => {
  runtime = createTestRuntime();
});

afterEach(() => {
  runtime.dispose();
  vi.clearAllMocks();
  ent.ai = false;
});

describe('useAiResumeAccess', () => {
  it('reads the ai_resume gate from /api/jobs/access, loading first', async () => {
    fetchAccess.mockResolvedValue({
      features: { ai_resume: { allowed: false, state: 'upgrade', message: 'Pro includes it' } },
    });
    const { result } = renderHook(() => useAiResumeAccess('test'), { wrapper });
    expect(result.current.state).toBe('loading');
    await waitFor(() => expect(result.current.state).toBe('upgrade'));
    expect(result.current.allowed).toBe(false);
    expect(result.current.message).toBe('Pro includes it');
    expect(fetchAccess).toHaveBeenCalledWith('/api/jobs/access');

    result.current.startUpgrade();
    expect(upgrade.open).toHaveBeenCalledWith(
      expect.objectContaining({ featureLabel: 'AI résumé tools', source: 'jobs:test' }),
    );
  });

  it('says when no plan includes the tools yet', async () => {
    fetchAccess.mockResolvedValue({
      features: { ai_resume: { allowed: false, state: 'unavailable' } },
    });
    const { result } = renderHook(() => useAiResumeAccess('test'), { wrapper });
    await waitFor(() => expect(result.current.state).toBe('unavailable'));
    expect(result.current.message).toMatch(/aren’t part of any plan yet/);
  });

  it('keeps the last answer through a re-check, and hides only when the new one says no', async () => {
    const granted = { features: { ai_resume: { allowed: true, state: 'granted' } } };
    fetchAccess.mockResolvedValue(granted);
    const { result } = renderHook(() => useAiResumeAccess('test'), { wrapper });
    await waitFor(() => expect(result.current.state).toBe('granted'));

    // Back on the tab: the re-check is still in flight, and the tools stay.
    let answer: (value: unknown) => void = () => {};
    fetchAccess.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    act(() => resetAiResumeAccessCache(runtime));
    expect(fetchAccess).toHaveBeenCalledTimes(2);
    expect(result.current.allowed).toBe(true);

    // A re-check that fails is no answer.
    await act(async () => answer(null));
    expect(result.current.state).toBe('granted');

    fetchAccess.mockResolvedValueOnce({
      features: { ai_resume: { allowed: false, state: 'upgrade' } },
    });
    await act(async () => resetAiResumeAccessCache(runtime));
    await waitFor(() => expect(result.current.state).toBe('upgrade'));
    expect(result.current.allowed).toBe(false);
  });

  it('falls back to the entitlement flag, without an upgrade pitch, when the gate is unreadable', async () => {
    fetchAccess.mockResolvedValue(null);
    ent.ai = true;
    const { result } = renderHook(() => useAiResumeAccess('test'), { wrapper });
    await waitFor(() => expect(result.current.state).toBe('granted'));
    expect(result.current.allowed).toBe(true);
  });

  it('calls a failed check unknown, does not keep it, and recovers on retry', async () => {
    fetchAccess.mockResolvedValueOnce({
      features: { ai_resume: { allowed: false, state: 'unknown' } },
    });
    const { result, unmount } = renderHook(() => useAiResumeAccess('test'), { wrapper });
    await waitFor(() => expect(result.current.state).toBe('unknown'));
    expect(result.current.message).not.toMatch(/plan/);

    const granted = { features: { ai_resume: { allowed: true, state: 'granted' } } };
    fetchAccess.mockResolvedValueOnce(granted);
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.state).toBe('granted'));
    unmount();

    runtime.queryClient.clear();
    fetchAccess.mockRejectedValueOnce(new Error('503'));
    const failed = renderHook(() => useAiResumeAccess('test'), { wrapper });
    await waitFor(() => expect(failed.result.current.state).toBe('unknown'));
    failed.unmount();
    runtime.queryClient.clear();
    fetchAccess.mockResolvedValueOnce(granted);
    const reopened = renderHook(() => useAiResumeAccess('test'), { wrapper });
    await waitFor(() => expect(reopened.result.current.state).toBe('granted'));
  });

  it('asks again on its own after a failed check', async () => {
    vi.useFakeTimers();
    try {
      fetchAccess.mockRejectedValueOnce(new Error('503')).mockRejectedValueOnce(new Error('503'));
      fetchAccess.mockResolvedValueOnce({
        features: { ai_resume: { allowed: true, state: 'granted' } },
      });
      const { result } = renderHook(() => useAiResumeAccess('test'), { wrapper });
      await act(async () => {
        await Promise.resolve();
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(result.current.state).toBe('unknown');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(result.current.state).toBe('unknown');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(result.current.state).toBe('granted');
    } finally {
      vi.useRealTimers();
    }
  });
});

it('stops asking after two failed re-checks and keeps the entitlement meanwhile', async () => {
  vi.useFakeTimers();
  try {
    ent.ai = true;
    fetchAccess.mockImplementation(
      () => new Promise((_, reject) => setTimeout(() => reject(new Error('503')), 50)),
    );
    const allowed: boolean[] = [];
    renderHook(
      () => {
        const access = useAiResumeAccess('test');
        allowed.push(access.allowed);
      },
      { wrapper },
    );
    for (let elapsed = 0; elapsed < 120_000; elapsed += 1_000) {
      await act(() => vi.advanceTimersByTimeAsync(1_000));
    }
    expect(fetchAccess).toHaveBeenCalledTimes(3);
    expect(allowed.slice(allowed.indexOf(true))).not.toContain(false);
  } finally {
    vi.useRealTimers();
  }
});
