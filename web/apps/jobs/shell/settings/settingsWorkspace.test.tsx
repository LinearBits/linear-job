/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leaveUnsaved } from '@jobs/hooks/useUnsavedEdits';

const state = vi.hoisted(() => ({
  signedIn: true,
  impersonating: false,
  entitled: true,
  disabled: new Set<string>(),
}));

vi.mock('@jobs/shell/apply/templates/useTemplateProfile', async () => {
  const { EMPTY_PROFILE } = await import('@jobs/shell/apply/templates/writingContext');
  return { useTemplateProfile: () => EMPTY_PROFILE };
});
vi.mock('@/platform/config/useSiteConfigFeatures', async (load) => {
  const features = await load<typeof import('@/platform/config/useSiteConfigFeatures')>();
  return {
    ...features,
    useFeatureFlag: (key: Parameters<typeof features.useFeatureFlag>[0]) =>
      features.useFeatureFlag(key) && !state.disabled.has(key),
    useFeatureGate: () => (flags: readonly string[]) =>
      flags.every((flag) => !state.disabled.has(flag)),
  };
});

vi.mock('@/platform/session/authContext', () => ({
  useAuth: () => ({
    loading: false,
    impersonating: state.impersonating,
    userId: state.signedIn ? 'u-1' : null,
    isAnonymous: !state.signedIn,
    configured: true,
  }),
  useAuthOptional: () => ({
    profile: state.signedIn ? { id: 'u-1', email: 'me@example.com' } : null,
    userId: state.signedIn ? 'u-1' : null,
    isAnonymous: !state.signedIn,
  }),
}));

vi.mock('@jobs/hooks/useSignedIn', () => ({
  useSignedIn: () => state.signedIn,
}));

vi.mock('@linearbits/shared/ui/toast', () => ({
  useToast: () => ({ push: vi.fn() }),
}));

vi.mock('@/shell/jobsSettingsSeam', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/shell/jobsSettingsSeam')>();
  return {
    ...actual,
    JobsNotificationPreferencesSection: ({
      onDirtyChange,
    }: {
      onDirtyChange?: (dirty: boolean) => void;
    }) => (
      <div>
        <span>Notification preferences</span>
        <button tabIndex={0} type="button" onClick={() => onDirtyChange?.(true)}>
          Mark notifications dirty
        </button>
      </div>
    ),
    useEntitlements: () => ({ can: () => state.entitled }),
  };
});

const mailMocks = vi.hoisted(() => ({
  getMailSignature: vi.fn(),
  saveMailSignature: vi.fn(),
  getMailForwarding: vi.fn(),
  saveMailForwarding: vi.fn(),
}));
vi.mock('@jobs/shell/pipeline/inbox/mailActionsApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/shell/pipeline/inbox/mailActionsApi')>();
  return { ...actual, ...mailMocks };
});

const pipelinePolicy = vi.hoisted(() => vi.fn());
vi.mock('@jobs/platform/api/platformClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/platform/api/platformClient')>();
  return {
    ...actual,
    platformFetchResult: (...args: Parameters<typeof actual.platformFetchResult>) =>
      args[0] === '/api/jobs/pipeline/policy'
        ? pipelinePolicy(...args)
        : actual.platformFetchResult(...args),
  };
});

const autoApplyMocks = vi.hoisted(() => ({
  getApplyInboxHealth: vi.fn(),
  getApplyPreferences: vi.fn(),
  saveApplyPreferences: vi.fn(),
}));
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/shell/hub/auto-apply/autoApplyApi')>();
  return { ...actual, ...autoApplyMocks };
});

vi.mock('@jobs/shell/onboarding/onboardingApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/shell/onboarding/onboardingApi')>();
  return {
    ...actual,
    getSetupStatus: vi.fn(async () => ({
      resume: true,
      preferences: true,
      applyInbox: true,
      aiApply: true,
      aiApplyMode: 'hybrid',
      aiApplyEntitled: true,
      matching: true,
      kit: false,
      vault: true,
      companion: true,
    })),
  };
});

vi.mock('./settingsApi', () => ({
  listConnectedApps: vi.fn(async () => ({ apps: [], mcpUrl: 'https://linearbits.com/api/mcp' })),
  disconnectApp: vi.fn(),
  getTelegram: vi.fn(async () => ({
    configured: true,
    botUsername: 'LinearBitsJobsBot',
    link: { linked: false, dailySummary: true, summaryHour: 8 },
  })),
  createTelegramLinkCode: vi.fn(),
  updateTelegram: vi.fn(),
  unlinkTelegram: vi.fn(),
}));

vi.mock('@/platform/api/profileIntegrationsApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/platform/api/profileIntegrationsApi')>();
  return {
    ...actual,
    getProfileIntegrations: vi.fn(async () => ({
      ok: true,
      data: {
        openai: { configured: false },
        ai: {
          activeProvider: 'anthropic',
          providers: [{ provider: 'anthropic', configured: true, active: true }],
        },
      },
    })),
    getIntegrationCatalog: vi.fn(async () => null),
  };
});

vi.mock('@jobs/shell/hub/shared/useCompanionBridge', () => ({
  useCompanionBridge: () => ({ state: { connected: true } }),
}));

const aiApplyApiMocks = vi.hoisted(() => ({
  getAIApplyOverview: vi.fn(),
  saveAIApplySettings: vi.fn(),
}));
const portalIdentityMocks = vi.hoisted(() => ({
  getPortalIdentity: vi.fn(),
}));
vi.mock('@jobs/shell/settings/portalIdentityApi', () => portalIdentityMocks);
vi.mock('@jobs/shell/apply/ai-apply/aiApplyApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/shell/apply/ai-apply/aiApplyApi')>();
  return { ...actual, ...aiApplyApiMocks };
});
vi.mock('@jobs/shell/apply/ai-apply/RejectionPatternsCard', () => ({
  RejectionPatternsCard: () => <div>Learned decline patterns</div>,
}));
vi.mock('@jobs/shell/apply/ai-apply/ATSHealthStrip', () => ({
  ATSHealthStrip: () => <div>ATS board reliability</div>,
}));
vi.mock('@jobs/shell/apply/ai-apply/AIApplySubpanels', () => ({
  AIApplyGatedWorkspace: () => <div>Upgrade to LinearBits Pro for AI Apply</div>,
}));

import { JobsSettingsPage } from './JobsSettingsPage';

function LocationProbe() {
  const loc = useLocation();
  return <output data-testid="loc">{`${loc.pathname}${loc.search}${loc.hash}`}</output>;
}

function renderSettings(initialPath: string) {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <LocationProbe />
      <JobsSettingsPage />
    </MemoryRouter>,
  );
}

describe('Jobs Settings Workspace (ERP redesign)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    state.signedIn = true;
    state.impersonating = false;
    state.entitled = true;
    state.disabled.clear();
    aiApplyApiMocks.getAIApplyOverview.mockResolvedValue({
      settings: {
        enabled: true,
        mode: 'hybrid',
        autoThreshold: 75,
        reviewQueueCap: 15,
        reapplyCooldownDays: 90,
        consentToAutoSubmit: true,
        consentToCreateAccounts: true,
        reviewBeforeSubmit: false,
      },
      pacing: {
        dailyLimit: 25,
        maxDailyLimit: 50,
        usedToday: 3,
        usedTodayTotal: 3,
        limits: { dailyMax: 25, hourlyMax: 6, perSiteDailyMax: 3, minGapSeconds: 180 },
      },
      identity: {
        email: 'alex@careers.linearbits.com',
        username: 'alex.rivera',
        inboxStatus: 'active',
        secretsReady: true,
        hasCustomPassword: false,
      },
      accountSites: ['Workday', 'iCIMS'],
      accounts: [],
      aiAvailable: true,
      counts: { queued: 0 },
    });
    aiApplyApiMocks.saveAIApplySettings.mockImplementation(
      async (patch: Record<string, unknown>) => ({
        enabled: true,
        mode: 'hybrid',
        autoThreshold: 75,
        reviewQueueCap: 15,
        reapplyCooldownDays: 90,
        consentToAutoSubmit: true,
        consentToCreateAccounts: true,
        reviewBeforeSubmit: false,
        ...patch,
      }),
    );
    pipelinePolicy.mockResolvedValue({ ok: true, data: { autoClose: true, noResponseDays: 45 } });
    autoApplyMocks.getApplyInboxHealth.mockResolvedValue({
      address: 'alex@careers.linearbits.com',
      active: true,
    });
    autoApplyMocks.getApplyPreferences.mockResolvedValue({
      titles: ['Staff Engineer', 'Backend Engineer'],
      locations: ['Austin, TX'],
      locationPrefs: [{ name: 'Austin, TX', modes: ['remote'] }],
      radiusKm: 50,
      remotePref: 'remote',
      experienceLevels: [],
      jobTypes: [],
      contractTypes: [],
      industries: [],
      excludedCompanies: [],
      sources: [],
      minSalary: 180000,
      minHourlyRate: null,
      salaryCurrency: 'USD',
      matchFloor: 75,
      dailyCap: 15,
      weeklyGoal: 10,
      autopilotEnabled: true,
    });
    portalIdentityMocks.getPortalIdentity.mockResolvedValue({
      identity: {
        email: 'alex@careers.linearbits.com',
        username: 'alex.rivera',
        inboxStatus: 'active',
        secretsReady: true,
        hasCustomPassword: true,
        sharedPasswordWeak: false,
      },
      accounts: [],
      accountSites: ['Workday', 'iCIMS'],
    });
    mailMocks.getMailSignature.mockResolvedValue('Alex Rivera\nStaff Engineer');
    mailMocks.saveMailSignature.mockImplementation(async (value: string) => value);
    mailMocks.getMailForwarding.mockResolvedValue({
      forwarding: { forwardAll: false, labels: ['interview', 'offer'] },
      labels: ['interview', 'offer', 'rejection'],
    });
    mailMocks.saveMailForwarding.mockImplementation(async (next: unknown) => next);
  });

  afterEach(() => {
    cleanup();
  });

  it('renders the Hub with KPIs, live current-value summaries, Cards/List toggle, and inline search', async () => {
    renderSettings('/jobs/settings');

    expect(await screen.findByRole('heading', { level: 1, name: 'General settings' })).toBeTruthy();
    const nav = screen.getByRole('navigation', { name: 'Settings sections' });
    expect(within(nav).getByText('Workspace')).toBeTruthy();
    expect(within(nav).getByText('By feature')).toBeTruthy();
    expect(within(nav).getByText('Personal & data')).toBeTruthy();

    // Live current-value summaries appear on Hub cards.
    expect(await screen.findByText(/2 titles · 75% floor · 15\/day/)).toBeTruthy();
    expect(await screen.findByText(/Auto-close 45d · Inbox ready/)).toBeTruthy();

    // Toggle "Current values" switch hides summaries.
    const valuesSwitch = screen.getByRole('switch', { name: 'Current values' });
    expect(valuesSwitch.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(valuesSwitch);
    expect(screen.queryByText(/2 titles · 75% floor · 15\/day/)).toBeNull();

    // Switch layout from Cards to List.
    fireEvent.click(screen.getByRole('radio', { name: 'List' }));
    expect(window.localStorage.getItem('linearbits:jobs:settings:hub-layout')).toBe('list');

    // Keyboard combobox search finds individual settings and jumps on Enter.
    const search = screen.getByRole('combobox', { name: 'Search settings' });
    fireEvent.change(search, { target: { value: 'Undo send' } });
    expect(await screen.findByRole('listbox', { name: 'Matching settings' })).toBeTruthy();
    fireEvent.keyDown(search, { key: 'Enter' });

    await waitFor(() =>
      expect(screen.getByTestId('loc').textContent).toMatch(/^\/jobs\/settings\/pipeline/),
    );
  });

  it('browses and filters All settings with ?q= and ?area= URL parameters', async () => {
    renderSettings('/jobs/settings/all');

    expect(await screen.findByRole('heading', { level: 1, name: 'All settings' })).toBeTruthy();
    const areaSelect = screen.getByLabelText('Settings page') as HTMLSelectElement;
    fireEvent.change(areaSelect, { target: { value: 'Display preferences' } });
    expect(screen.getByTestId('loc').textContent).toContain('area=Display+preferences');

    const descriptions = screen.getByRole('switch', { name: 'Descriptions' });
    fireEvent.click(descriptions);
    expect(screen.getByText('Switch Jobs spacing between Compact and Comfortable.')).toBeTruthy();

    const input = screen.getByRole('combobox', { name: 'Find a setting' });
    fireEvent.change(input, { target: { value: 'Workspace density' } });
    expect(await screen.findByText(/1 setting matches/)).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() =>
      expect(screen.getByTestId('loc').textContent).toBe('/jobs/settings/preferences'),
    );
  });

  it('renders Feature configuration list and individual feature detail pages', async () => {
    renderSettings('/jobs/settings/features');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Feature configuration' }),
    ).toBeTruthy();

    const mainBody = document.querySelector<HTMLElement>('.jobs-settings-body')!;
    fireEvent.click(within(mainBody).getByRole('link', { name: /Apply inbox/ }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Apply inbox configuration' }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: /Email signature & undo send/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Apply inbox threads/ })).toBeTruthy();
  });

  it('edits Pipeline rules and Inbox signature with SaveBar and guards unsaved changes on navigation', async () => {
    renderSettings('/jobs/settings/pipeline');
    expect(await screen.findByRole('heading', { level: 1, name: 'Pipeline & inbox' })).toBeTruthy();

    // Signature editor loads saved signature and activates SaveBar when edited.
    const sigInput = (await screen.findByLabelText('Email signature')) as HTMLTextAreaElement;
    expect(sigInput.value).toBe('Alex Rivera\nStaff Engineer');
    fireEvent.change(sigInput, { target: { value: 'Alex Rivera\nPrincipal Engineer' } });

    // Attempting to navigate via the sidebar triggers the in-app ConfirmDialog guard.
    const nav = screen.getByRole('navigation', { name: 'Settings sections' });
    fireEvent.click(within(nav).getByRole('link', { name: 'Display preferences' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Leave without saving?' });

    // Back while that question is open stays on the page and asks nothing more.
    const leave = vi.fn();
    const stay = vi.fn();
    leaveUnsaved(leave, stay);
    expect(stay).toHaveBeenCalledTimes(1);
    expect(leave).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByTestId('loc').textContent).toBe('/jobs/settings/pipeline');

    // Save signature via SaveBar button.
    fireEvent.click(screen.getByRole('button', { name: 'Save signature' }));
    await waitFor(() =>
      expect(mailMocks.saveMailSignature).toHaveBeenCalledWith('Alex Rivera\nPrincipal Engineer'),
    );

    // Inline forwarding checkboxes and undo send controls render directly on the page.
    expect(await screen.findByLabelText('Forward everything')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: '20s' }));
    expect(screen.getByRole('radio', { name: '20s' }).getAttribute('aria-checked')).toBe('true');

    // Now that signature is saved, sidebar navigation succeeds without prompt.
    fireEvent.click(within(nav).getByRole('link', { name: 'Display preferences' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Display preferences' }),
    ).toBeTruthy();
  });

  it('edits Display preferences (density, pipeline view, Home cards, Studio dock) immediately', async () => {
    renderSettings('/jobs/settings/preferences');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Display preferences' }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: 'Comfortable' }));
    expect(screen.getByRole('radio', { name: 'Comfortable' }).getAttribute('aria-checked')).toBe(
      'true',
    );

    fireEvent.click(screen.getByRole('radio', { name: 'Board' }));
    expect(screen.getByRole('radio', { name: 'Board' }).getAttribute('aria-checked')).toBe('true');

    const dockSwitch = screen.getByRole('switch', { name: /Show right studio dock/ });
    expect(dockSwitch.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(dockSwitch);
    expect(dockSwitch.getAttribute('aria-checked')).toBe('false');

    fireEvent.click(screen.getByRole('button', { name: 'Reset dock' }));
    expect(dockSwitch.getAttribute('aria-checked')).toBe('true');
  });

  it('lets guests edit local settings (Search & board, Display, This device) and prompts on account-only pages', async () => {
    state.signedIn = false;
    renderSettings('/jobs/settings');
    expect(await screen.findByRole('heading', { level: 1, name: 'General settings' })).toBeTruthy();
    expect(screen.getAllByText('Guest').length).toBeGreaterThan(0);

    // Search & board lets guests change the weekly target saved on this device.
    const nav = screen.getByRole('navigation', { name: 'Settings sections' });
    fireEvent.click(within(nav).getByRole('link', { name: 'Search & board' }));
    expect(
      ((await screen.findByLabelText('Weekly application target')) as HTMLSelectElement).disabled,
    ).toBe(false);

    // Display preferences works for guests.
    fireEvent.click(within(nav).getByRole('link', { name: 'Display preferences' }));
    expect(await screen.findByRole('radio', { name: 'Comfortable' })).toBeTruthy();

    // Privacy & data exposes DeviceDataSection for guests + sign-in prompt for account exports.
    fireEvent.click(within(nav).getByRole('link', { name: 'Privacy & data' }));
    expect(
      await screen.findByRole('button', { name: 'Clear Jobs data on this device' }),
    ).toBeTruthy();
    expect(screen.getByText('Sign in to export account data')).toBeTruthy();

    // Account-only pages show inline sign-in prompt while keeping the Settings sidebar intact.
    fireEvent.click(within(nav).getByRole('link', { name: 'Notifications' }));
    expect(await screen.findByText('Sign in to manage notifications')).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Settings sections' })).toBeTruthy();
  });

  it('handles ?find= focus navigation by clearing the query param and focusing the matching control', async () => {
    renderSettings('/jobs/settings/preferences?find=Show%20right%20studio%20dock');
    await waitFor(() => {
      expect(screen.getByTestId('loc').textContent).toBe('/jobs/settings/preferences');
    });
    const dockSwitch = screen.getByRole('switch', { name: /Show right studio dock/ });
    expect(document.activeElement).toBe(dockSwitch);
  });

  it('supports sidebar search jumping to All settings with ?q= and ⌘S save shortcut on SaveBar', async () => {
    renderSettings('/jobs/settings/pipeline');
    const sigInput = (await screen.findByLabelText('Email signature')) as HTMLTextAreaElement;
    fireEvent.change(sigInput, { target: { value: 'Updated via shortcut' } });
    fireEvent.keyDown(window, { key: 's', metaKey: true });
    await waitFor(() =>
      expect(mailMocks.saveMailSignature).toHaveBeenCalledWith('Updated via shortcut'),
    );

    const sidebarSearch = screen.getByRole('searchbox', { name: 'Search all settings' });
    fireEvent.change(sidebarSearch, { target: { value: 'telegram' } });
    fireEvent.submit(sidebarSearch.closest('form')!);
    await waitFor(() =>
      expect(screen.getByTestId('loc').textContent).toBe('/jobs/settings/all?q=telegram'),
    );
  });

  it('supports Discard changes on Pipeline rules SaveBar and redirects unknown sub-routes to Hub', async () => {
    renderSettings('/jobs/settings/pipeline');
    const days = (await screen.findByLabelText(
      'Days without meaningful activity',
    )) as HTMLInputElement;
    expect(days.value).toBe('45');
    const panel = screen.getByRole('region', { name: 'Pipeline rules' });
    expect(panel.getAttribute('data-slot')).toBe('form-card');
    const card = within(panel);
    const save = card.queryByRole<HTMLButtonElement>('button', { name: 'Save rules' });
    expect(save === null || save.disabled).toBe(true);
    fireEvent.change(days, { target: { value: '90' } });
    expect(card.getByRole<HTMLButtonElement>('button', { name: 'Save rules' }).disabled).toBe(
      false,
    );
    fireEvent.click(card.getByRole('button', { name: 'Discard changes' }));
    expect(days.value).toBe('45');

    cleanup();
    renderSettings('/jobs/settings/does-not-exist');
    await waitFor(() => expect(screen.getByTestId('loc').textContent).toBe('/jobs/settings'));
    expect(await screen.findByRole('heading', { level: 1, name: 'General settings' })).toBeTruthy();
  });

  it('mounts Getting started, Match preferences, and AI Apply sub-pages with entitlement and impersonation guards', async () => {
    renderSettings('/jobs/settings/getting-started');
    expect(await screen.findByRole('heading', { level: 1, name: 'Getting started' })).toBeTruthy();
    expect(await screen.findByRole('heading', { name: /Add your résumé/ })).toBeTruthy();

    cleanup();
    renderSettings('/jobs/settings/matching');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Match preferences' }),
    ).toBeTruthy();
    const titlesInput = (await screen.findByLabelText(/Target titles/)) as HTMLInputElement;
    expect(titlesInput.value).toBe('Staff Engineer, Backend Engineer');

    cleanup();
    renderSettings('/jobs/settings/ai-apply');
    expect(await screen.findByRole('heading', { level: 1, name: 'AI Apply' })).toBeTruthy();
    expect(await screen.findByText('Learned decline patterns')).toBeTruthy();
    expect(screen.queryByText(/Muted roles and companies/i)).toBeNull();
    expect(screen.getByText('ATS board reliability')).toBeTruthy();

    // Non-entitled member sees portal login & site accounts under Pipeline & inbox.
    cleanup();
    state.entitled = false;
    renderSettings('/jobs/settings/pipeline');
    expect(await screen.findByRole('heading', { name: 'Applies as' })).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Site accounts' })).toBeTruthy();

    // Non-entitled member sees the Pro gate inside AI Apply settings.
    cleanup();
    renderSettings('/jobs/settings/ai-apply');
    expect(await screen.findByText('Upgrade to LinearBits Pro for AI Apply')).toBeTruthy();

    // Impersonating admin sees read-only note instead of private credentials.
    cleanup();
    state.entitled = true;
    state.impersonating = true;
    renderSettings('/jobs/settings/ai-apply');
    expect(
      await screen.findByText(
        /AI Apply automation and saved employer portal credentials are private/,
      ),
    ).toBeTruthy();
  });
});
