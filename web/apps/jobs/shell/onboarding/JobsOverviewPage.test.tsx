/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CHROME_EXTENSION_STORE_URL } from '@jobs/lib/extensionStores';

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

const flagsMock = vi.hoisted(() => ({
  jobs_extension: true,
}));

const bridgeStateMock = vi.hoisted(() => ({
  installed: false,
  connected: false,
  connectionId: null as string | null,
  accountMismatch: false,
  pairingPending: false,
  staleConnection: false,
}));

vi.mock('@/platform/session/authContext', () => ({
  useAuthOptional: () => authMock,
  useAuth: () => authMock,
}));

vi.mock('@linearbits/shared/billing/EntitlementsProvider', () => ({
  useOptionalEntitlements: () => entitlementsMock,
}));

vi.mock('@/platform/config/useSiteConfigFeatures', () => ({
  useFeatureFlag: (key: string) => (key === 'jobs_extension' ? flagsMock.jobs_extension : true),
  useFeatureFlagReader: () => (key: string) =>
    key === 'jobs_extension' ? flagsMock.jobs_extension : true,
  useSiteContactEmail: () => 'hello@example.com',
}));

vi.mock('@jobs/shell/hub/shared/useCompanionBridge', () => ({
  useCompanionBridge: () => ({
    state: bridgeStateMock,
  }),
}));

vi.mock('@/hooks/useJobsAccess', () => ({
  useJobsAccess: () => true,
}));

vi.mock('@/shell/auth/AuthButton', () => ({
  AuthButton: () => (
    <button tabIndex={0} type="button" data-testid="auth-user-menu">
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
    flagsMock.jobs_extension = true;
    bridgeStateMock.installed = false;
    bridgeStateMock.connected = false;
    bridgeStateMock.connectionId = null;
    bridgeStateMock.accountMismatch = false;
    bridgeStateMock.pairingPending = false;
    bridgeStateMock.staleConnection = false;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
  });

  it('renders the interactive workflow workbench, all 6 Jobs capabilities, and the Job Companion extension for signed-out guests', () => {
    vi.stubEnv('VITE_JOB_EXTENSION_CHROME_URL', DEFAULT_CHROME_EXTENSION_STORE_URL);
    render(
      <MemoryRouter initialEntries={['/jobs/overview']}>
        <JobsOverviewPage />
      </MemoryRouter>,
    );

    const breadcrumb = within(screen.getByRole('navigation', { name: 'Breadcrumb' }));
    expect(breadcrumb.getByRole('link', { name: 'LinearBits' }).getAttribute('href')).toBe(
      '/company',
    );
    expect(breadcrumb.getByText('Linear Jobs')).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Product sections' })).toBeNull();
    expect(
      screen.getAllByRole('button', { name: /Create a free account/i }).length,
    ).toBeGreaterThan(0);

    // Interactive workflow workbench (Tailor & track -> Approval gate -> Apply proof)
    const workbench = within(screen.getByTestId('jobs-workflow-preview'));
    fireEvent.click(workbench.getByRole('button', { name: /Tailor résumé & kit/i }));
    expect(workbench.getByRole('status').textContent).toContain('94%');

    fireEvent.click(workbench.getByRole('button', { name: /Advance to Applied/i }));
    fireEvent.click(workbench.getByRole('button', { name: /Advance to Interview/i }));
    expect(workbench.getByRole('status').textContent).toContain('Interview stage active');

    fireEvent.click(workbench.getByRole('tab', { name: /Approval gate/i }));
    fireEvent.click(workbench.getByRole('button', { name: /Approve exact answer/i }));
    expect(workbench.getByRole('status').textContent).toContain('Exact approved words locked');

    fireEvent.click(workbench.getByRole('button', { name: /Test CAPTCHA pause/i }));
    expect(workbench.getByRole('status').textContent).toContain('held credit refunded');

    fireEvent.click(workbench.getByRole('tab', { name: /Apply proof/i }));
    expect(workbench.getByText('sha256:9f4c…e821')).toBeTruthy();
    fireEvent.click(workbench.getByRole('button', { name: /Save reusable answer to vault/i }));
    expect(workbench.getByRole('status').textContent).toContain('Answer Vault updated');

    expect(screen.getByText('Companies & Jobs')).toBeTruthy();
    expect(screen.getByText('Résumé Studio & Parser')).toBeTruthy();
    expect(screen.getByText('AI Apply & Answer Vault')).toBeTruthy();
    expect(screen.getByText('Pipeline & Recruiter Inbox')).toBeTruthy();
    expect(screen.getByText('Interviews & Mock Prep')).toBeTruthy();
    expect(screen.getByText('Salaries & Search Logs')).toBeTruthy();

    // Job Companion Chrome extension band + Chrome Web Store CTA
    const companion = within(screen.getByTestId('jobs-companion-section'));
    expect(
      companion.getByRole('heading', { name: /Bring Linear Jobs onto every job board/i }),
    ).toBeTruthy();
    const installLink = companion.getByRole('link', { name: /Add to Chrome/i });
    expect(installLink.getAttribute('href')).toBe(DEFAULT_CHROME_EXTENSION_STORE_URL);
    expect(installLink.getAttribute('target')).toBe('_blank');

    // Interactive Side Panel preview (Role -> Apply -> Track)
    const preview = within(screen.getByTestId('jobs-companion-preview'));
    fireEvent.click(preview.getByRole('button', { name: /Save to pipeline/i }));
    expect(preview.getByRole('status').textContent).toContain('Synced to Linear Jobs pipeline');

    fireEvent.click(preview.getByRole('tab', { name: 'Apply' }));
    fireEvent.click(preview.getByRole('button', { name: /Smart Fill & Attach/i }));
    expect(preview.getByRole('status').textContent).toContain('Filled 8 empty fields');
    fireEvent.click(preview.getByRole('button', { name: /Undo autofill/i }));
    expect(preview.getByRole('status').textContent).toContain('Dry-run preview');

    fireEvent.click(preview.getByRole('tab', { name: 'Track' }));
    expect(preview.getByText('4 / 5 applied')).toBeTruthy();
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
    expect(screen.queryByText(/Browse companies and save roles free/i)).toBeNull();
    expect(screen.getAllByRole('link', { name: /Open Pipeline/i }).length).toBeGreaterThan(0);
    expect(screen.getByText(/LinearBits Pro active/i)).toBeTruthy();
  });

  it('hides the Job Companion section when jobs_extension is disabled', () => {
    flagsMock.jobs_extension = false;

    render(
      <MemoryRouter initialEntries={['/jobs/overview']}>
        <JobsOverviewPage />
      </MemoryRouter>,
    );

    expect(screen.queryByTestId('jobs-companion-section')).toBeNull();
  });

  it('shows connected status when Job Companion is installed and connected', () => {
    authMock.isAnonymous = false;
    authMock.userId = 'u-jobs';
    bridgeStateMock.installed = true;
    bridgeStateMock.connected = true;
    bridgeStateMock.connectionId = 'conn-1';

    render(
      <MemoryRouter initialEntries={['/jobs/overview']}>
        <JobsOverviewPage />
      </MemoryRouter>,
    );

    const companion = within(screen.getByTestId('jobs-companion-section'));
    const statusLink = companion.getByRole('link', { name: /Connected in this browser/i });
    expect(statusLink.getAttribute('href')).toBe('/jobs/apply/ai?view=setup#extension');
    expect(companion.queryByRole('link', { name: /Add to Chrome/i })).toBeNull();
  });

  it('offers one-click pairing when installed and unpaired', () => {
    authMock.isAnonymous = false;
    authMock.userId = 'u-jobs';
    bridgeStateMock.installed = true;
    bridgeStateMock.connected = false;

    render(
      <MemoryRouter initialEntries={['/jobs/overview']}>
        <JobsOverviewPage />
      </MemoryRouter>,
    );

    const companion = within(screen.getByTestId('jobs-companion-section'));
    const connectLink = companion.getByRole('link', { name: /Connect Job Companion/i });
    expect(connectLink.getAttribute('href')).toBe('/jobs/apply/ai?view=setup#extension');
  });
});
