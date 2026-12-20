/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const refresh = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@linearbits/shared/billing/EntitlementsProvider', () => ({
  useOptionalEntitlements: () => ({
    me: null,
    meError: true,
    meHidden: false,
    loading: false,
    refresh,
  }),
}));
vi.mock('@/hooks/useEntitlements', () => ({
  useEntitlements: () => ({ minPlan: () => 'pro', catalog: [], ensureCatalog: vi.fn() }),
}));
vi.mock('@/platform/session/authContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/session/authContext')>()),
  useAuthOptional: () => ({ profile: { id: 'member-1' }, isAnonymous: false, loading: false }),
}));
vi.mock('@/store/workspace', () => ({
  useWorkspaceNavigation: () => ({ enterProfile: vi.fn() }),
}));

import { AIApplyUpsell } from './AIApplyUpsell';

afterEach(cleanup);

it('offers a retry, not an upgrade, when the plan could not be read', () => {
  render(<AIApplyUpsell title="Unlock AI Apply" lede="You pick the jobs." />);
  expect(screen.getByText('We could not confirm your plan')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Upgrade/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(refresh).toHaveBeenCalledTimes(1);
});
