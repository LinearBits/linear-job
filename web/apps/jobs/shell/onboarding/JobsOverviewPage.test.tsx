/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const authMock = vi.hoisted(() => ({
  configured: true,
  loading: false,
  isAnonymous: true,
  userId: null as string | null,
  profile: null as Record<string, unknown> | null,
}));

const entitlementsMock = vi.hoisted(() => ({
  planId: 'free',
  effectivePlanId: 'free',
  isAdmin: false,
  me: null as Record<string, unknown> | null,
}));

vi.mock('@/platform/session/authContext', () => ({
  useAuthOptional: () => authMock,
  useAuth: () => authMock,
}));

vi.mock('@linearbits/shared/billing/EntitlementsProvider', () => ({
  useOptionalEntitlements: () => entitlementsMock,
}));

vi.mock('@/hooks/useJobsAccess', () => ({
  useJobsAccess: () => true,
}));

vi.mock('@/shell/auth/AuthButton', () => ({
  AuthButton: () => (
    <button type="button" data-testid="auth-user-menu">
      Account
    </button>
  ),
}));

import { JobsOverviewPage } from './JobsOverviewPage';

describe('Level 2 JobsOverviewPage (/jobs guest & /jobs/overview)', () => {
  beforeEach(() => {
    authMock.loading = false;
    authMock.isAnonymous = true;
    authMock.userId = null;
    authMock.profile = null;
    entitlementsMock.planId = 'free';
    entitlementsMock.effectivePlanId = 'free';
    entitlementsMock.isAdmin = false;
  });

  afterEach(cleanup);

  it('renders interactive role feedback and all 6 Jobs capabilities for signed-out guests', () => {
    render(
      <MemoryRouter initialEntries={['/jobs/overview']}>
        <JobsOverviewPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('navigation', { name: 'Breadcrumb' }).textContent).toContain(
      'Linear Jobs',
    );
    expect(screen.getByRole('button', { name: /Create a free account/i })).toBeTruthy();

    // Live tailor + pipeline stage feedback
    fireEvent.click(screen.getByRole('button', { name: /Tailor résumé & kit/i }));
    expect(screen.getByRole('status').textContent).toContain('94%');

    fireEvent.click(screen.getByRole('button', { name: /Advance to Applied/i }));
    fireEvent.click(screen.getByRole('button', { name: /Advance to Interview/i }));
    expect(screen.getByRole('status').textContent).toContain('Interview stage active');

    expect(screen.getByText('Scout & Company Radar')).toBeTruthy();
    expect(screen.getByText('Résumé Studio & Parser')).toBeTruthy();
    expect(screen.getByText('AI Apply & Browser Companion')).toBeTruthy();
  });

  it('hides Create a free account and guest copy when signed in', () => {
    authMock.isAnonymous = false;
    authMock.userId = 'u-jobs';
    authMock.profile = { id: 'u-jobs', email: 'eng@linearbits.com' };
    entitlementsMock.effectivePlanId = 'pro';

    render(
      <MemoryRouter initialEntries={['/jobs/overview']}>
        <JobsOverviewPage />
      </MemoryRouter>,
    );

    expect(screen.queryByRole('button', { name: /Create a free account/i })).toBeNull();
    expect(screen.queryByText(/Sign in to sync your pipeline/i)).toBeNull();
    expect(screen.getAllByRole('link', { name: /Jobs Cockpit/i }).length).toBeGreaterThan(0);
    expect(screen.getByText(/LinearBits Pro active/i)).toBeTruthy();
  });
});
