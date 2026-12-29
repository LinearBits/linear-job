/**
 * @vitest-environment happy-dom
 */
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const billing = vi.hoisted(() => ({ value: null as Record<string, unknown> | null }));
vi.mock('@linearbits/shared/billing/EntitlementsProvider', () => ({
  useOptionalEntitlements: () => billing.value,
}));

const access = vi.hoisted(() => vi.fn());
vi.mock('@jobs/platform/api/jobsFeatureAccess', () => ({
  getJobsFeatureState: access,
}));

import { useAiApplyPlan } from './useAiApplyPlan';

const plan = (allowed: boolean) => renderHook(() => useAiApplyPlan(() => allowed)).result.current;
const account = { accountKey: 'member-1', me: { plan_id: 'free' }, meError: false };

beforeEach(() => {
  billing.value = account;
  access.mockReset().mockResolvedValue('upgrade');
});

describe('useAiApplyPlan', () => {
  it('allows the Free trial when the Jobs server grants access', async () => {
    billing.value = { ...account, accountKey: 'trial-user' };
    access.mockResolvedValue('granted');
    const hook = renderHook(() => useAiApplyPlan(() => false));
    await waitFor(() => expect(hook.result.current).toBe('granted'));
  });

  it('locks only a plan that was read and lacks AI Apply', async () => {
    const hook = renderHook(() => useAiApplyPlan(() => false));
    await waitFor(() => expect(hook.result.current).toBe('locked'));
    expect(plan(true)).toBe('granted');
  });

  it('is no answer while the plan loads or after it failed to load', () => {
    billing.value = { ...account, me: null };
    expect(plan(false)).toBe('checking');
    billing.value = { ...account, me: null, meError: true };
    expect(plan(false)).toBe('unknown');
  });

  it('is locked for a guest', () => {
    billing.value = { ...account, accountKey: 'anonymous', me: null };
    expect(plan(false)).toBe('locked');
  });
});
