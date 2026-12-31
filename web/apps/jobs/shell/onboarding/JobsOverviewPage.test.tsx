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

  it('renders Ness leaning over the interactive AI Apply React Flow canvas', async () => {
    render(
      <MemoryRouter initialEntries={['/jobs/overview']}>
        <JobsOverviewPage />
      </MemoryRouter>,
    );

    const canvas = await screen.findByTestId('jobs-ai-apply-flow-canvas');
    expect(canvas.getAttribute('data-active-gate')).toBe('approval');

    fireEvent.click(screen.getByRole('button', { name: /Preflight scan/i }));
    expect(canvas.getAttribute('data-active-gate')).toBe('preflight');

    fireEvent.click(screen.getByRole('button', { name: /Paced ATS receipts/i }));
    expect(canvas.getAttribute('data-active-gate')).toBe('receipts');
  });

  it('renders interactive role feedback, all 6 Jobs capabilities, and the Job Companion Chrome extension for signed-out guests', () => {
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
    expect(screen.getByRole('img', { name: /Ness, Big O City/i })).toBeTruthy();
    expect(screen.getByText('Ness · Big O City')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Create a free account/i })).toBeTruthy();

    // Interactive AI Apply guardrail deck (Preflight -> Needs you -> Proof)
    const aiDeck = within(screen.getByTestId('jobs-ai-apply-deck'));
    fireEvent.click(aiDeck.getByRole('button', { name: /Run dry-run check/i }));
    expect(aiDeck.getByRole('status').textContent).toContain('0 credits spent');

    fireEvent.click(aiDeck.getByRole('tab', { name: /Needs you/i }));
    fireEvent.click(aiDeck.getByRole('button', { name: /Approve exact text/i }));
    expect(aiDeck.getByRole('status').textContent).toContain('Approved words locked');

    fireEvent.click(aiDeck.getByRole('tab', { name: /Proof/i }));
    expect(aiDeck.getByText(/sha256:9f4c/i)).toBeTruthy();
    fireEvent.click(aiDeck.getByRole('button', { name: /Save reusable answer to library/i }));
    expect(aiDeck.getByRole('status').textContent).toContain('learned this reusable answer');

    // Live tailor + pipeline stage feedback
    const stage = within(screen.getByTestId('jobs-live-feedback-stage'));
    fireEvent.click(stage.getByRole('button', { name: /Tailor résumé & kit/i }));
    expect(stage.getByRole('status').textContent).toContain('94%');

    fireEvent.click(stage.getByRole('button', { name: /Advance to Applied/i }));
    fireEvent.click(stage.getByRole('button', { name: /Advance to Interview/i }));
    expect(stage.getByRole('status').textContent).toContain('Interview stage active');

    expect(screen.getByText('Companies & Jobs')).toBeTruthy();
    expect(screen.getByText('Résumé Studio & Parser')).toBeTruthy();
    expect(screen.getByText('AI Apply & Browser Companion')).toBeTruthy();

    // Sub-nav includes Chrome Extension anchor
    const subNav = within(screen.getByRole('navigation', { name: 'Product sections' }));
    const extNavLink = subNav.getByRole('link', { name: 'Chrome Extension' });
    expect(extNavLink.getAttribute('href')).toBe('#job-companion');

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
    expect(screen.queryByText(/Sign in to sync your pipeline/i)).toBeNull();
    expect(screen.getAllByRole('link', { name: /Jobs Cockpit/i }).length).toBeGreaterThan(0);
    expect(screen.getByText(/LinearBits Pro active/i)).toBeTruthy();
  });

  it('hides the Job Companion section and sub-nav link when jobs_extension is disabled', () => {
    flagsMock.jobs_extension = false;

    render(
      <MemoryRouter initialEntries={['/jobs/overview']}>
        <JobsOverviewPage />
      </MemoryRouter>,
    );

    expect(screen.queryByTestId('jobs-companion-section')).toBeNull();
    const subNav = within(screen.getByRole('navigation', { name: 'Product sections' }));
    expect(subNav.queryByRole('link', { name: 'Chrome Extension' })).toBeNull();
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
