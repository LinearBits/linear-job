/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  listConnectedApps: vi.fn(),
  disconnectApp: vi.fn(),
  getTelegram: vi.fn(),
  createTelegramLinkCode: vi.fn(),
  updateTelegram: vi.fn(),
  unlinkTelegram: vi.fn(),
  getOAuthClient: vi.fn(),
  approveOAuth: vi.fn(),
}));
const auth = vi.hoisted(() => ({ impersonating: false }));
const disabled = vi.hoisted(() => new Set<string>());
vi.mock('@/platform/config/useSiteConfigFeatures', async (load) => {
  const features = await load<typeof import('@/platform/config/useSiteConfigFeatures')>();
  return {
    ...features,
    useFeatureFlag: (key: Parameters<typeof features.useFeatureFlag>[0]) =>
      features.useFeatureFlag(key) && !disabled.has(key),
    useFeatureGate: () => (flags: readonly string[]) => flags.every((flag) => !disabled.has(flag)),
  };
});
const listDevices = vi.hoisted(() => vi.fn().mockResolvedValue([]));
vi.mock('@jobs/shell/hub/shared/extensionApi', async (load) => ({
  ...(await load<typeof import('@jobs/shell/hub/shared/extensionApi')>()),
  listExtensionDevices: listDevices,
}));
const pipelinePolicy = vi.hoisted(() => vi.fn());
vi.mock('./settingsApi', () => api);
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
vi.mock('@/platform/session/authContext', () => ({
  useAuth: () => ({
    loading: false,
    impersonating: auth.impersonating,
    userId: 'u-1',
    isAnonymous: false,
    configured: true,
  }),
  useAuthOptional: () => ({ profile: { id: 'u-1', email: 'me@example.com' }, userId: 'u-1' }),
}));
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));
const goalApi = vi.hoisted(() => ({ updateWeeklyGoal: vi.fn().mockResolvedValue({ ok: true }) }));
vi.mock('@jobs/shell/jobs/data/jobsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/jobsApi')>()),
  updateWeeklyGoal: goalApi.updateWeeklyGoal,
}));
const pushToast = vi.hoisted(() => vi.fn());
vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => ({ push: pushToast }) }));
vi.mock('@/shell/jobsSettingsSeam', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/shell/jobsSettingsSeam')>();
  return {
    ...actual,
    JobsNotificationPreferencesSection: () => <div>Notification preferences</div>,
    useEntitlements: () => ({ can: () => true }),
  };
});
vi.mock('./portalIdentityApi', () => ({
  getPortalIdentity: vi.fn(async () => ({
    identity: {
      email: 'sam@careers.linearbits.com',
      username: 'sam.dev',
      inboxStatus: 'active',
      secretsReady: true,
      hasCustomPassword: false,
      sharedPasswordWeak: false,
    },
    accounts: [],
    accountSites: ['Workday', 'iCIMS'],
  })),
}));
vi.mock('@jobs/shell/pipeline/inbox/MailForwardingMenu', () => ({
  MailForwardingMenu: () => (
    <button tabIndex={0} type="button">
      Forwarding
    </button>
  ),
  MailForwardingFields: () => <div>Forwarding fields</div>,
}));
vi.mock('@jobs/shell/pipeline/inbox/mailActionsApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/shell/pipeline/inbox/mailActionsApi')>();
  return {
    ...actual,
    getMailSignature: vi.fn(async () => ''),
    saveMailSignature: vi.fn(async (sig: string) => sig),
  };
});
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => ({
  getApplyInboxHealth: vi.fn(async () => ({ address: 'sam@careers.linearbits.com' })),
  getApplyPreferences: vi.fn(async () => ({
    titles: [],
    locations: [],
    locationPrefs: [],
    radiusKm: 50,
    remotePref: 'any',
    experienceLevels: [],
    jobTypes: [],
    contractTypes: [],
    industries: [],
    excludedCompanies: [],
    sources: [],
    minSalary: null,
    minHourlyRate: null,
    salaryCurrency: 'USD',
    matchFloor: 60,
    dailyCap: 10,
    weeklyGoal: 5,
    autopilotEnabled: false,
  })),
}));
vi.mock('@jobs/shell/onboarding/onboardingApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/shell/onboarding/onboardingApi')>();
  return {
    ...actual,
    getSetupStatus: vi.fn(async () => ({
      resume: false,
      preferences: false,
      applyInbox: false,
      aiApply: false,
      aiApplyMode: 'manual',
      matching: false,
      kit: false,
    })),
  };
});
const integrationsApi = vi.hoisted(() => ({
  getProfileIntegrations: vi.fn(),
  getIntegrationCatalog: vi.fn(),
  connectAIProvider: vi.fn(),
  activateAIProvider: vi.fn(),
  verifyAIProvider: vi.fn(),
  disconnectAIProvider: vi.fn(),
  updateAIFeatureRoutes: vi.fn(),
}));
vi.mock('@/platform/api/profileIntegrationsApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/platform/api/profileIntegrationsApi')>();
  return { ...actual, ...integrationsApi };
});
vi.mock('@/hooks/usePersonalizationAccess', () => ({
  usePersonalizationAccess: () => ({
    planUnresolved: false,
    canMark: true,
    needsSignIn: false,
    requireAccount: vi.fn(),
  }),
}));

import { ConnectAppPage, denialUrl, redirectUriMatches } from './ConnectAppPage';
import { JobsSettingsPage } from './JobsSettingsPage';
import { SettingsLayout } from './SettingsLayout';
import { getApplyInboxHealth } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { getPortalIdentity } from './portalIdentityApi';

function LocationProbe() {
  const loc = useLocation();
  return <output data-testid="loc">{`${loc.pathname}${loc.search}${loc.hash}`}</output>;
}

function renderAt(path: string, ui: React.ReactElement) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <LocationProbe />
      {ui}
    </MemoryRouter>,
  );
}

describe('Jobs settings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    disabled.clear();
    auth.impersonating = false;
    pipelinePolicy.mockResolvedValue({ ok: true, data: { autoClose: true, noResponseDays: 60 } });
    api.listConnectedApps.mockResolvedValue({
      mcpUrl: 'https://linearbits.com/api/mcp',
      apps: [
        {
          clientId: 'lbc_1',
          clientName: 'Claude',
          scopes: ['jobs:read', 'jobs:write'],
          connectedAt: '2026-11-01T00:00:00Z',
        },
      ],
    });
    api.disconnectApp.mockResolvedValue(undefined);
    api.getTelegram.mockResolvedValue({
      configured: true,
      botUsername: 'LinearBitsJobsBot',
      link: { linked: false, dailySummary: true, summaryHour: 8 },
    });
    integrationsApi.getProfileIntegrations.mockResolvedValue({
      ok: true,
      data: { openai: { configured: false }, ai: { providers: [] } },
    });
    integrationsApi.getIntegrationCatalog.mockResolvedValue(null);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows when an allocated inbox cannot reliably send or receive mail', async () => {
    vi.mocked(getApplyInboxHealth).mockResolvedValueOnce({
      address: 'sam@careers.linearbits.com',
      status: 'degraded',
      active: false,
      checks: {
        outboundSender: true,
        inboundDomain: true,
        mx: false,
        webhookSignature: true,
        forwarding: true,
      },
    });
    renderAt('/jobs/settings/pipeline', <JobsSettingsPage />);
    expect(await screen.findByText(/Your apply inbox is not ready/)).toBeTruthy();
    expect(screen.getByLabelText('Your apply address')).toBeTruthy();
  });

  it('distinguishes a failed health check from an unallocated address, and retries it', async () => {
    vi.mocked(getApplyInboxHealth).mockRejectedValueOnce(new Error('offline'));
    renderAt('/jobs/settings#mailbox', <JobsSettingsPage />);
    const failure = await screen.findByText(/Could not check your apply inbox/);
    expect(screen.queryByText(/Your apply address appears once/)).toBeNull();
    const card = failure.closest('section')!;
    fireEvent.click(within(card).getByRole('button', { name: 'Retry' }));
    expect(((await screen.findByLabelText('Your apply address')) as HTMLInputElement).value).toBe(
      'sam@careers.linearbits.com',
    );
  });

  it('links support from the not-ready warning', async () => {
    vi.mocked(getApplyInboxHealth).mockResolvedValueOnce({
      address: 'sam@careers.linearbits.com',
      status: 'degraded',
      active: false,
      checks: {
        outboundSender: true,
        inboundDomain: true,
        mx: false,
        webhookSignature: true,
        forwarding: true,
      },
    });
    renderAt('/jobs/settings/pipeline', <JobsSettingsPage />);
    const link = await screen.findByRole('link', { name: 'Contact support' });
    expect(link.getAttribute('href')).toMatch(/^mailto:support@linearbits\.com/);
  });

  it('shows setup status without a delivery warning before an address is assigned', async () => {
    vi.mocked(getApplyInboxHealth).mockResolvedValueOnce({
      status: 'unavailable',
      active: false,
      checks: {
        outboundSender: false,
        inboundDomain: false,
        mx: false,
        webhookSignature: false,
        forwarding: false,
      },
    });
    renderAt('/jobs/settings/pipeline', <JobsSettingsPage />);
    expect(await screen.findByText(/Your apply address appears once/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Contact support' })).toBeNull();
  });

  it('retries connected assistants that failed to load', async () => {
    api.listConnectedApps.mockRejectedValueOnce(new Error('down'));
    renderAt('/jobs/settings/connections', <JobsSettingsPage />);
    const alert = await screen.findByText('Could not load your connected assistants.');
    fireEvent.click(
      within(alert.closest('[role="alert"]')!).getByRole('button', { name: 'Retry' }),
    );
    expect(await screen.findByRole('list', { name: 'Connected assistants' })).toBeTruthy();
    expect(api.listConnectedApps).toHaveBeenCalledTimes(2);
  });

  it('lists connected assistants with the server address and disconnects one', async () => {
    renderAt('/jobs/settings#connected-apps', <JobsSettingsPage />);
    expect(((await screen.findByLabelText('MCP server address')) as HTMLInputElement).value).toBe(
      'https://linearbits.com/api/mcp',
    );
    const list = await screen.findByRole('list', { name: 'Connected assistants' });
    expect(within(list).getByText('Read Jobs · Act in Jobs')).toBeTruthy();
    const disconnect = within(list).getByRole('button', { name: 'Disconnect Claude' });
    disconnect.focus();
    fireEvent.click(disconnect);
    const dialog = screen.getByRole('alertdialog', { name: 'Disconnect Claude?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(api.disconnectApp).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(disconnect));
    fireEvent.click(disconnect);
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Disconnect' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('list', { name: 'Connected assistants' })).toBeNull(),
    );
    expect(api.disconnectApp).toHaveBeenCalledWith('lbc_1');
    await waitFor(() => expect(document.activeElement?.id).toBe('connected-apps'));
    expect(screen.getByText('No assistants connected yet.')).toBeTruthy();
  });

  it('lists only the permissions each assistant actually holds', async () => {
    api.listConnectedApps.mockResolvedValueOnce({
      apps: [
        { clientId: 'a', clientName: 'Study', scopes: ['learn:read'] },
        { clientId: 'b', clientName: 'Work', scopes: ['workspace:read', 'erp:read'] },
      ],
    });
    renderAt('/jobs/settings/connections', <JobsSettingsPage />);
    const list = within(await screen.findByRole('list', { name: 'Connected assistants' }));
    expect(list.getByText('Read Learn')).toBeTruthy();
    expect(list.getByText('Search workspace titles · Read ERP')).toBeTruthy();
    expect(list.queryByText(/Read Jobs/)).toBeNull();
  });

  it('searches connected assistants and explains exactly the granted scopes', async () => {
    api.listConnectedApps.mockResolvedValueOnce({
      apps: [
        { clientId: 'a', clientName: 'Résumé helper', scopes: ['jobs:read'] },
        { clientId: 'b', clientName: 'Research', scopes: ['workspace:read', 'other:read'] },
      ],
    });
    renderAt('/jobs/settings/connections', <JobsSettingsPage />);
    const search = await screen.findByRole('searchbox', { name: 'Search connected assistants' });
    fireEvent.change(search, { target: { value: ' READ JOBS ' } });
    expect(screen.queryByRole('button', { name: 'Disconnect Research' })).toBeNull();
    const row = screen.getByRole('button', { name: 'Permissions for Résumé helper' });
    fireEvent.click(row);
    expect(row.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(/Search jobs and see matches/)).toBeTruthy();
    expect(screen.queryByText(/Approval starts AI Apply/)).toBeNull();
    fireEvent.click(row);
    expect(row.getAttribute('aria-expanded')).toBe('false');
    fireEvent.change(search, { target: { value: 'none' } });
    expect(screen.getByText('No matching assistants.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filter' }));
    expect(document.activeElement).toBe(search);
    fireEvent.click(screen.getByRole('button', { name: 'Permissions for Research' }));
    expect(screen.getByText('other:read')).toBeTruthy();
    expect(api.disconnectApp).not.toHaveBeenCalled();
  });

  it('links Telegram with a code, then edits the summary hour', async () => {
    api.createTelegramLinkCode.mockResolvedValue({
      code: 'ABCD2345',
      expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      deepLink: 'https://t.me/LinearBitsJobsBot?start=ABCD2345',
    });
    const tab = { location: { href: '' }, close: vi.fn() };
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    renderAt('/jobs/settings/notifications', <JobsSettingsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Link Telegram' }));
    const open = await screen.findByRole('link', { name: 'Open Telegram' });
    expect(openSpy).toHaveBeenCalledWith('', 'linearbits_telegram');
    expect(tab.location.href).toBe('https://t.me/LinearBitsJobsBot?start=ABCD2345');
    openSpy.mockRestore();
    expect(open.getAttribute('href')).toBe('https://t.me/LinearBitsJobsBot?start=ABCD2345');
    expect(screen.getByText('/start ABCD2345')).toBeTruthy();

    // Checking before pressing Start says so instead of doing nothing visible.
    fireEvent.click(screen.getByRole('button', { name: 'I’ve linked it' }));
    await waitFor(() =>
      expect(pushToast).toHaveBeenCalledWith(expect.stringMatching(/^Not linked yet/), 'info'),
    );

    api.getTelegram.mockResolvedValue({
      configured: true,
      link: { linked: true, dailySummary: true, summaryHour: 8 },
    });
    api.updateTelegram.mockResolvedValue({ linked: true, dailySummary: true, summaryHour: 6 });
    fireEvent.click(screen.getByRole('button', { name: 'I’ve linked it' }));
    const hour = (await screen.findByLabelText('Send it at')) as HTMLSelectElement;
    fireEvent.change(hour, { target: { value: '6' } });
    await waitFor(() => expect(api.updateTelegram).toHaveBeenCalledWith({ summaryHour: 6 }));
    await waitFor(() => expect(hour.value).toBe('6'));
  });

  it('replaces a Telegram code after it expires', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    api.createTelegramLinkCode
      .mockResolvedValueOnce({
        code: 'EXPIRED',
        expiresAt: new Date(Date.now() - 1000).toISOString(),
      })
      .mockResolvedValueOnce({
        code: 'FRESH',
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
      });
    try {
      renderAt('/jobs/settings/notifications', <JobsSettingsPage />);
      fireEvent.click(await screen.findByRole('button', { name: 'Link Telegram' }));
      const again = await screen.findByRole('button', { name: 'Get a new code' });
      await waitFor(() => expect(again).toHaveProperty('disabled', false));
      fireEvent.click(again);
      expect(await screen.findByText('/start FRESH')).toBeTruthy();
      expect(screen.queryByText('/start EXPIRED')).toBeNull();
    } finally {
      open.mockRestore();
    }
  });

  it('keeps Telegram linked when an older refresh resolves afterwards', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const unlinked = {
      configured: true,
      link: { linked: false, dailySummary: true, summaryHour: 8 },
    };
    let finish!: (value: typeof unlinked) => void;
    api.getTelegram
      .mockResolvedValueOnce(unlinked)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce({ ...unlinked, link: { ...unlinked.link, linked: true } });
    api.createTelegramLinkCode.mockResolvedValueOnce({
      code: 'PENDING',
      expiresAt: new Date(Date.now() + 900_000).toISOString(),
    });
    try {
      renderAt('/jobs/settings/notifications', <JobsSettingsPage />);
      fireEvent.click(await screen.findByRole('button', { name: 'Link Telegram' }));
      const refresh = await screen.findByRole('button', { name: 'I’ve linked it' });
      fireEvent.click(refresh);
      fireEvent.click(refresh);
      await screen.findByText('Linked.');
      await act(async () => finish(unlinked));
      expect(screen.getByText('Linked.')).toBeTruthy();
    } finally {
      open.mockRestore();
    }
  });

  it('adds the MCP server to an assistant in one click', async () => {
    const openSpy = vi
      .spyOn(window, 'open')
      .mockReturnValue({ focus: vi.fn() } as unknown as Window);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    renderAt('/jobs/settings/connections', <JobsSettingsPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Add to Claude/ }));
    expect(openSpy).toHaveBeenCalledWith(
      'https://claude.ai/settings/connectors',
      'linearbits_mcp_claude',
    );
    expect(writeText).toHaveBeenCalledWith('https://linearbits.com/api/mcp');
    openSpy.mockRestore();
  });

  it('provides a settings link when the connector popup is blocked', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    try {
      renderAt('/jobs/settings/connections', <JobsSettingsPage />);
      fireEvent.click(await screen.findByRole('button', { name: /Add to Claude/ }));
      expect(screen.getByRole('link', { name: 'Open Claude settings' }).getAttribute('href')).toBe(
        'https://claude.ai/settings/connectors',
      );
    } finally {
      open.mockRestore();
    }
  });

  it('keeps an assistant disabled while its own disconnect is pending', async () => {
    let finish!: () => void;
    api.listConnectedApps.mockResolvedValueOnce({
      apps: [
        { clientId: 'a', clientName: 'Assistant A', scopes: [] },
        { clientId: 'b', clientName: 'Assistant B', scopes: [] },
      ],
    });
    api.disconnectApp.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    try {
      renderAt('/jobs/settings/connections', <JobsSettingsPage />);
      const first = await screen.findByRole<HTMLButtonElement>('button', {
        name: 'Disconnect Assistant A',
      });
      fireEvent.click(first);
      fireEvent.click(
        within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Disconnect' }),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Disconnect Assistant B' }));
      fireEvent.click(
        within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Disconnect' }),
      );
      await waitFor(() => expect(screen.queryByText('Assistant B')).toBeNull());
      expect(first.disabled).toBe(true);
      await act(async () => finish());
      expect(screen.queryByText('Assistant A')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('opens a provider key page from its tile and connects the copied key on return', async () => {
    const openSpy = vi
      .spyOn(window, 'open')
      .mockReturnValue({ focus: vi.fn() } as unknown as Window);
    const readText = vi.fn().mockResolvedValue('gsk_live_key_1234567890abcdef');
    vi.stubGlobal('navigator', { ...navigator, clipboard: { readText } });
    integrationsApi.connectAIProvider.mockResolvedValue({
      ok: true,
      data: { openai: { configured: false }, ai: { activeProvider: 'groq', providers: [] } },
    });
    renderAt('/jobs/settings/connections', <JobsSettingsPage />);
    const group = await screen.findByRole('group', { name: 'AI providers' });
    fireEvent.click(within(group).getByRole('button', { name: /Groq/ }));
    expect(openSpy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Open Groq/i }));
    expect(openSpy).toHaveBeenCalledWith('https://console.groq.com/keys', 'linearbits_ai_key_groq');
    window.dispatchEvent(new Event('focus'));
    await waitFor(() =>
      expect(integrationsApi.connectAIProvider).toHaveBeenCalledWith(
        expect.objectContaining({ provider: 'groq', apiKey: 'gsk_live_key_1234567890abcdef' }),
      ),
    );
    expect(readText).toHaveBeenCalledTimes(1);
    openSpy.mockRestore();
  });

  it('offers the exports as direct downloads on Privacy & data', async () => {
    renderAt('/jobs/settings/data', <JobsSettingsPage />);
    const exportSection = within(await screen.findByRole('region', { name: 'Download your data' }));
    const links = exportSection.getAllByRole('link', { name: 'Download' });
    const mail = links.find((a) => a.getAttribute('download') === 'apply-inbox.csv');
    expect(mail).toBeTruthy();
    expect(mail?.getAttribute('href')).toMatch(/\/api\/jobs\/mail\/export$/);
  });

  it('keeps the member’s mail export and forwarding out of an impersonated session', async () => {
    auth.impersonating = true;
    renderAt('/jobs/settings/data', <JobsSettingsPage />);
    const exportSection = within(await screen.findByRole('region', { name: 'Download your data' }));
    const downloads = exportSection
      .getAllByRole('link', { name: 'Download' })
      .map((a) => a.getAttribute('download'));
    expect(downloads).toContain('applications.csv');
    expect(downloads).not.toContain('apply-inbox.csv');

    cleanup();
    renderAt('/jobs/settings/pipeline', <JobsSettingsPage />);
    await screen.findByLabelText('Your apply address');
    expect(screen.queryByRole('button', { name: 'Forwarding' })).toBeNull();
    expect(screen.queryByText('Forwarding fields')).toBeNull();
  });

  it('opens OpenAI create-key tab, auto-detects key prefix, and connects a key', async () => {
    const openSpy = vi
      .spyOn(window, 'open')
      .mockReturnValue({ focus: vi.fn() } as unknown as Window);
    integrationsApi.connectAIProvider.mockResolvedValue({
      ok: true,
      data: {
        openai: { configured: false },
        ai: {
          activeProvider: 'anthropic',
          providers: [
            {
              provider: 'anthropic',
              configured: true,
              active: true,
              hint: 'sk-ant-…1234',
              model: 'claude-sonnet-4-6',
            },
          ],
        },
      },
    });
    renderAt('/jobs/settings/connections', <JobsSettingsPage />);
    const group = await screen.findByRole('group', { name: 'AI providers' });
    expect(screen.queryByRole('button', { name: /^Open OpenAI Platform/i })).toBeNull();
    fireEvent.click(within(group).getByRole('button', { name: /^ChatGPT \(OpenAI\)/ }));
    expect(openSpy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Open OpenAI Platform/i }));
    expect(openSpy).toHaveBeenCalledWith(
      'https://platform.openai.com/api-keys',
      'linearbits_ai_key_openai',
    );

    const input = screen.getByLabelText(/API key/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '"sk-ant-test-key-1234567890"' } });
    expect(screen.getByText(/Detected Claude \(Anthropic\) key prefix/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^Connect$/ }));
    await waitFor(() =>
      expect(integrationsApi.connectAIProvider).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: 'anthropic',
          apiKey: 'sk-ant-test-key-1234567890',
          activate: true,
        }),
      ),
    );
    openSpy.mockRestore();
  });

  it('confirms account-wide key removal and hides routes for paused tools', async () => {
    disabled.add('jobs_ai_apply');
    integrationsApi.getProfileIntegrations.mockResolvedValue({
      ok: true,
      data: {
        openai: { configured: true },
        ai: {
          activeProvider: 'openai',
          providers: [{ provider: 'openai', configured: true, active: true }],
        },
      },
    });
    integrationsApi.disconnectAIProvider.mockResolvedValue({
      ok: true,
      data: { openai: { configured: false }, ai: { providers: [] } },
    });
    renderAt('/jobs/settings/connections', <JobsSettingsPage />);
    const remove = await screen.findByRole('button', { name: 'Remove ChatGPT (OpenAI)' });
    expect(screen.queryByLabelText('AI Apply provider')).toBeNull();
    fireEvent.click(remove);
    const dialog = screen.getByRole('alertdialog', { name: 'Remove ChatGPT (OpenAI)?' });
    expect(integrationsApi.disconnectAIProvider).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(integrationsApi.disconnectAIProvider).toHaveBeenCalledWith('openai'),
    );
  });

  it('routes AI Apply under the feature key the server resolves (`apply`)', async () => {
    const connected = {
      openai: { configured: false },
      ai: {
        activeProvider: 'anthropic',
        providers: [
          { provider: 'anthropic', configured: true, active: true, model: 'claude-sonnet-4-6' },
        ],
      },
    };
    integrationsApi.getProfileIntegrations.mockResolvedValue({ ok: true, data: connected });
    integrationsApi.updateAIFeatureRoutes.mockResolvedValue({ ok: true, data: connected });
    renderAt('/jobs/settings/connections', <JobsSettingsPage />);
    const select = await screen.findByLabelText('AI Apply provider');
    fireEvent.change(select, { target: { value: 'anthropic' } });
    await waitFor(() =>
      expect(integrationsApi.updateAIFeatureRoutes).toHaveBeenCalledWith({
        apply: expect.objectContaining({ provider: 'anthropic' }),
      }),
    );
  });

  it('redirects legacy ?companion=pair#extension links into AI & connections and loads paired devices', async () => {
    disabled.add('jobs_ai_apply');
    renderAt('/jobs/settings?companion=pair#extension', <JobsSettingsPage />);
    await waitFor(() =>
      expect(screen.getByTestId('loc').textContent).toBe(
        '/jobs/settings/connections?companion=pair#extension',
      ),
    );
    await waitFor(() => expect(listDevices).toHaveBeenCalledOnce());
  });

  it('omits paused integrations, related API calls, and exports', async () => {
    for (const flag of ['jobs_inbox', 'jobs_connectors', 'jobs_extension', 'billing']) {
      disabled.add(flag);
    }
    renderAt('/jobs/settings/connections', <JobsSettingsPage />);
    await screen.findByRole('group', { name: 'AI providers' });
    expect(screen.queryByRole('region', { name: 'Job Companion' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'AI assistants' })).toBeNull();
    expect(api.listConnectedApps).not.toHaveBeenCalled();
    expect(listDevices).not.toHaveBeenCalled();
    expect(api.getTelegram).not.toHaveBeenCalled();
    expect(getApplyInboxHealth).not.toHaveBeenCalled();

    cleanup();
    renderAt('/jobs/settings/data', <JobsSettingsPage />);
    expect(screen.queryByRole('link', { name: /Manage plan and credits/ })).toBeNull();
    const exportSection = within(await screen.findByRole('region', { name: 'Download your data' }));
    const downloads = exportSection
      .getAllByRole('link', { name: 'Download' })
      .map((a) => a.getAttribute('download'));
    expect(downloads).toContain('applications.csv');
    expect(downloads).not.toContain('apply-inbox.csv');
  });

  it('keeps failed Telegram settings reachable via legacy #telegram redirect for a retry', async () => {
    api.getTelegram.mockRejectedValueOnce(new Error('offline'));
    renderAt('/jobs/settings#telegram', <JobsSettingsPage />);
    await waitFor(() =>
      expect(screen.getByTestId('loc').textContent).toBe('/jobs/settings/notifications#telegram'),
    );
    const card = within(await screen.findByRole('region', { name: 'Telegram' }));
    expect(await card.findByText('Could not load Telegram settings.')).toBeTruthy();
    fireEvent.click(card.getByRole('button', { name: 'Retry' }));
    expect(await card.findByRole('button', { name: 'Link Telegram' })).toBeTruthy();
  });

  it('hides Telegram section when no Telegram bot is configured', async () => {
    api.getTelegram.mockResolvedValueOnce({ configured: false, link: { linked: false } });
    renderAt('/jobs/settings/notifications', <JobsSettingsPage />);
    await waitFor(() => expect(document.getElementById('telegram')).toBeNull());
    expect(screen.queryByRole('link', { name: 'Telegram' })).toBeNull();
  });

  it('requires confirmation before unlinking Telegram', async () => {
    api.getTelegram.mockResolvedValueOnce({
      configured: true,
      link: { linked: true, dailySummary: false, summaryHour: 8 },
    });
    api.unlinkTelegram.mockResolvedValueOnce(undefined);
    renderAt('/jobs/settings/notifications', <JobsSettingsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Unlink Telegram' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Unlink Telegram?' });
    expect(api.unlinkTelegram).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Unlink Telegram' }));
    expect(await screen.findByRole('button', { name: 'Link Telegram' })).toBeTruthy();
    expect(api.unlinkTelegram).toHaveBeenCalledTimes(1);
  });

  it('keeps pipeline controls hidden until saved rules load, then allows retry without losing edits', async () => {
    const failure = { ok: false, status: 404, error: 'Request failed (404)' };
    let resolveInitial!: (value: typeof failure) => void;
    pipelinePolicy.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveInitial = resolve;
        }),
    );
    renderAt('/jobs/settings#pipeline-rules', <JobsSettingsPage />);
    const card = within(await screen.findByRole('region', { name: 'Pipeline rules' }));
    expect(card.getByRole('status').textContent).toMatch(/Loading pipeline rules/);
    expect(card.queryByRole('spinbutton')).toBeNull();
    await act(async () => resolveInitial(failure));
    expect(await card.findByText('Could not load your pipeline rules.')).toBeTruthy();
    expect(card.queryByText(/404/)).toBeNull();
    expect(card.queryByRole('checkbox')).toBeNull();
    expect(card.queryByRole('button', { name: 'Save rules' })).toBeNull();
    fireEvent.click(card.getByRole('button', { name: 'Retry' }));
    const days = await card.findByRole<HTMLInputElement>('spinbutton');
    fireEvent.change(days, { target: { value: '13' } });
    const save = card.getByRole<HTMLButtonElement>('button', { name: 'Save rules' });
    expect(save.disabled).toBe(true);
    expect(days.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(days, { target: { value: '28' } });
    pipelinePolicy.mockResolvedValueOnce(failure);
    fireEvent.click(save);
    expect(await card.findByText(/Could not save your pipeline rules/)).toBeTruthy();
    expect(days.value).toBe('28');
    expect(card.queryByText(/404/)).toBeNull();
    fireEvent.click(save);
    await waitFor(() => expect(card.queryByRole('alert')).toBeNull());
    expect(pipelinePolicy).toHaveBeenCalledTimes(4);
  });

  it('keeps unverified AI keys hidden until a successful retry', async () => {
    integrationsApi.getProfileIntegrations.mockResolvedValueOnce({ ok: false, status: 503 });
    renderAt('/jobs/settings#ai-keys', <JobsSettingsPage />);
    const card = within(await screen.findByRole('region', { name: 'AI providers' }));
    expect(await card.findByText('Could not load your AI providers.')).toBeTruthy();
    expect(card.queryByRole('group', { name: 'AI providers' })).toBeNull();
    fireEvent.click(card.getByRole('button', { name: 'Retry' }));
    expect(await card.findByRole('group', { name: 'AI providers' })).toBeTruthy();
  });

  it('keeps Pipeline rules out of impersonated Settings sessions', async () => {
    auth.impersonating = true;
    renderAt('/jobs/settings/pipeline', <JobsSettingsPage />);
    expect(await screen.findByText(/Pipeline rules and private Apply inbox controls/)).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Pipeline rules' })).toBeNull();
    expect(pipelinePolicy).not.toHaveBeenCalled();
    const pageNav = screen.getByRole('navigation', { name: 'On this page' });
    expect(within(pageNav).queryByRole('link', { name: 'Pipeline rules' })).toBeNull();
    expect(within(pageNav).queryByRole('link', { name: 'Signature & send' })).toBeNull();
    expect(within(pageNav).queryByRole('link', { name: 'Forwarding' })).toBeNull();
  });

  it('gates site-account secret controls when secretsReady is false and scrolls to #site-accounts after load', async () => {
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    vi.mocked(getPortalIdentity).mockResolvedValueOnce({
      identity: {
        email: 'sam@careers.linearbits.com',
        username: 'sam.dev',
        inboxStatus: 'active',
        secretsReady: false,
        hasCustomPassword: false,
        sharedPasswordWeak: false,
      },
      accounts: [
        {
          id: 'acct-1',
          siteKey: 'workday:acme',
          siteLabel: 'Acme (Workday)',
          loginUrl: 'https://acme.wd5.myworkdayjobs.com/',
          username: 'sam.dev',
          status: 'verified',
          createdBy: 'ai',
          createdAt: '2026-11-01T00:00:00Z',
          updatedAt: '2026-11-01T00:00:00Z',
        },
      ],
      accountSites: ['Workday'],
    });
    renderAt('/jobs/settings/pipeline#site-accounts', <JobsSettingsPage />);
    const accounts = within(await screen.findByRole('region', { name: 'Site accounts' }));
    expect(accounts.getByText('Acme (Workday)')).toBeTruthy();
    expect(accounts.getByText(/Encrypted password storage is unavailable/)).toBeTruthy();
    expect(accounts.queryByRole('button', { name: /Add portal login/ })).toBeNull();
    expect(accounts.queryByRole('button', { name: 'Update password' })).toBeNull();
    expect(accounts.queryByRole('button', { name: /Show password/ })).toBeNull();
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
  });

  it('requires a site password even when an older shared password exists', async () => {
    vi.mocked(getPortalIdentity).mockResolvedValueOnce({
      identity: {
        email: 'sam@careers.linearbits.com',
        username: 'sam.dev',
        inboxStatus: 'active',
        secretsReady: true,
        hasCustomPassword: true,
        sharedPasswordWeak: true,
      },
      accounts: [],
      accountSites: ['Workday'],
    });
    renderAt('/jobs/settings/pipeline#apply-identity', <JobsSettingsPage />);
    const accounts = within(await screen.findByRole('region', { name: 'Site accounts' }));
    fireEvent.click(accounts.getByRole('button', { name: /Add portal login/ }));
    expect(accounts.queryByLabelText(/Use my shared Linear Jobs portal password/)).toBeNull();

    cleanup();
    vi.mocked(getPortalIdentity).mockResolvedValueOnce({
      identity: {
        email: 'sam@careers.linearbits.com',
        username: 'sam.dev',
        inboxStatus: 'active',
        secretsReady: true,
        hasCustomPassword: true,
        sharedPasswordWeak: false,
      },
      accounts: [],
      accountSites: ['Workday'],
    });
    renderAt('/jobs/settings/pipeline#site-accounts', <JobsSettingsPage />);
    const strongAccounts = within(await screen.findByRole('region', { name: 'Site accounts' }));
    fireEvent.click(strongAccounts.getByRole('button', { name: /Add portal login/ }));
    expect(strongAccounts.queryByLabelText(/Use my shared Linear Jobs portal password/)).toBeNull();
    expect((strongAccounts.getByLabelText('Password') as HTMLInputElement).required).toBe(true);
  });

  it('updates the anchor offset when the sticky section rail changes height in SettingsLayout', () => {
    let height = 105;
    let resize = () => {};
    const disconnect = vi.fn();
    const observe = vi.fn();
    const offsetHeight = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get');
    offsetHeight.mockImplementation(() => height);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe = observe;
        disconnect = disconnect;
      },
    );

    try {
      renderAt(
        '/jobs/settings',
        <SettingsLayout groups={[{ title: 'General', sections: [['general', 'General']] }]}>
          <section id="general" tabIndex={-1}>
            General settings
          </section>
        </SettingsLayout>,
      );
      const rail = screen.getByRole('navigation', { name: 'Settings sections' }).closest('aside');
      const layout = rail?.closest<HTMLElement>('[style*="--jobs-settings-rail-height"]');
      expect(observe).toHaveBeenCalledWith(rail, { box: 'border-box' });
      expect(layout?.style.getPropertyValue('--jobs-settings-rail-height')).toBe('105px');
      height = 116;
      resize();
      expect(layout?.style.getPropertyValue('--jobs-settings-rail-height')).toBe('116px');
      cleanup();
      expect(disconnect).toHaveBeenCalled();
    } finally {
      offsetHeight.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('updates weekly application target and unhides hidden companies on Search & board', async () => {
    window.localStorage.setItem(
      'linearbits:jobs:ui-prefs:v1',
      JSON.stringify({ hiddenCompanies: ['globex', 'initech'], weeklyGoal: 7 }),
    );
    renderAt('/jobs/settings#workspace-prefs', <JobsSettingsPage />);
    await waitFor(() =>
      expect(screen.getByTestId('loc').textContent).toBe('/jobs/settings/search#workspace-prefs'),
    );

    const card = await screen.findByTestId('settings-workspace-prefs');
    const goalSelect = within(card).getByLabelText(
      'Weekly application target',
    ) as HTMLSelectElement;
    // The account's goal replaces this device's copy once it loads.
    await waitFor(() => expect(goalSelect.value).toBe('5'));
    fireEvent.change(goalSelect, { target: { value: '15' } });
    expect(goalSelect.value).toBe('15');
    expect(goalApi.updateWeeklyGoal).toHaveBeenCalledWith(15);

    const unhideBtn = screen.getByRole('button', { name: 'Unhide all companies (2)' });
    fireEvent.click(unhideBtn);
    expect(screen.queryByRole('button', { name: /Unhide all companies/ })).toBeNull();
    expect(screen.queryByText('Job board defaults')).toBeNull();
    window.localStorage.removeItem('linearbits:jobs:ui-prefs:v1');
  });
});

describe('Connect an assistant', () => {
  const query =
    '?response_type=code&client_id=lbc_1&redirect_uri=http%3A%2F%2F127.0.0.1%3A3334%2Fcb&code_challenge=abc&code_challenge_method=S256&scope=jobs%3Aread%20jobs%3Awrite&state=s1';
  const assign = vi.fn();
  const basicClient = {
    client_id: 'lbc_1',
    client_name: 'Claude',
    redirect_uris: ['http://127.0.0.1:3334/cb'],
  };
  const platformClient = {
    ...basicClient,
    scopes_supported: ['jobs:read', 'jobs:write', 'learn:read', 'workspace:read', 'erp:read'],
  };
  const noScopes = query.replace('&scope=jobs%3Aread%20jobs%3Awrite', '');
  beforeEach(() => {
    vi.clearAllMocks();
    disabled.clear();
    auth.impersonating = false;
    api.getOAuthClient.mockResolvedValue(basicClient);
    api.approveOAuth.mockResolvedValue('http://127.0.0.1:3334/cb?code=lbo_x&state=s1');
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, assign },
    });
  });
  afterEach(() => cleanup());

  it('requires explicit permission to act and preserves the resource and state', async () => {
    const resource = 'https://linearbits.com/api/mcp';
    renderAt(`/connect${query}&resource=${encodeURIComponent(resource)}`, <ConnectAppPage />);
    expect(await screen.findByRole('heading', { name: 'Connect Claude?' })).toBeTruthy();
    expect(screen.getByText(/approve or decline matches/)).toBeTruthy();
    const write = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Act in Jobs' });
    expect(write.checked).toBe(false);
    fireEvent.click(write);
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('http://127.0.0.1:3334/cb?code=lbo_x&state=s1'),
    );
    expect(api.approveOAuth).toHaveBeenCalledWith(
      expect.objectContaining({
        clientId: 'lbc_1',
        codeChallengeMethod: 'S256',
        scope: 'jobs:read jobs:write',
        state: 's1',
        resource,
      }),
    );
  });

  it('defaults to Jobs read access and offers only supported reads for a scopeless client', async () => {
    api.getOAuthClient.mockResolvedValue(platformClient);
    renderAt(`/connect${noScopes}`, <ConnectAppPage />);
    const checks = await screen.findAllByRole<HTMLInputElement>('checkbox');
    expect(checks.map((box) => [box.getAttribute('aria-label'), box.checked])).toEqual([
      ['Read Jobs', true],
      ['Read Learn', false],
      ['Search workspace titles', false],
      ['Read ERP', false],
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    expect(api.approveOAuth).toHaveBeenCalledWith(expect.objectContaining({ scope: 'jobs:read' }));
  });

  it('allows a subset of requested reads without adding Jobs', async () => {
    api.getOAuthClient.mockResolvedValue(platformClient);
    renderAt(`/connect${noScopes}&scope=learn:read+erp:read`, <ConnectAppPage />);
    const learn = await screen.findByRole<HTMLInputElement>('checkbox', { name: 'Read Learn' });
    expect(learn.checked).toBe(true);
    expect(screen.queryByRole('checkbox', { name: 'Read Jobs' })).toBeNull();
    fireEvent.click(learn);
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    expect(api.approveOAuth).toHaveBeenCalledWith(expect.objectContaining({ scope: 'erp:read' }));
  });

  it('excludes known permissions unavailable to the signed-in account', async () => {
    api.getOAuthClient.mockResolvedValue({ ...basicClient, scopes_supported: ['learn:read'] });
    renderAt(`/connect${noScopes}&scope=learn:read+erp:read`, <ConnectAppPage />);
    await screen.findByText(/Unavailable for your account · Read ERP/);
    expect(screen.queryByRole('checkbox', { name: 'Read ERP' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    expect(api.approveOAuth).toHaveBeenCalledWith(expect.objectContaining({ scope: 'learn:read' }));
  });

  it('clears write access when read access is removed and keeps choices on a failed request', async () => {
    api.approveOAuth.mockRejectedValueOnce(new Error('Try again'));
    renderAt(`/connect${noScopes}&scope=jobs:write`, <ConnectAppPage />);
    const read = await screen.findByRole<HTMLInputElement>('checkbox', { name: 'Read Jobs' });
    const write = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Act in Jobs' });
    const allow = screen.getByRole<HTMLButtonElement>('button', { name: 'Allow' });
    expect(read.checked).toBe(true);
    expect(write.checked).toBe(false);
    fireEvent.click(write);
    fireEvent.click(read);
    expect(write.checked).toBe(false);
    expect(allow.disabled).toBe(true);
    fireEvent.click(write);
    expect(read.checked).toBe(true);
    fireEvent.click(allow);
    expect((await screen.findByRole('alert')).textContent).toBe('Try again');
    expect(write.checked).toBe(true);
    fireEvent.click(write);
    fireEvent.click(allow);
    expect(api.approveOAuth).toHaveBeenLastCalledWith(
      expect.objectContaining({ scope: 'jobs:read' }),
    );
  });

  it('keeps learn:write opt-in and shows CIMD Verified metadata badge', async () => {
    api.getOAuthClient.mockResolvedValue({
      ...platformClient,
      client_kind: 'cimd',
      scopes_supported: ['learn:read', 'learn:write', 'workspace:read', 'workspace:write'],
    });
    renderAt(`/connect${noScopes}&scope=learn:write+workspace:write`, <ConnectAppPage />);
    await screen.findByText('Verified metadata');
    const learnRead = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Read Learn' });
    const learnWrite = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Write Learn' });
    expect(learnRead.checked).toBe(true);
    expect(learnWrite.checked).toBe(false);
    fireEvent.click(learnWrite);
    fireEvent.click(learnRead);
    expect(learnWrite.checked).toBe(false);
  });

  it.each([
    'learn:read',
    'jobs:read+unknown',
    'jobs:read&scope=jobs:write',
    'jobs:read&resource=a&resource=b',
  ])('stops unsupported or ambiguous requests for %s', async (scope) => {
    renderAt(`/connect${noScopes}&scope=${scope}`, <ConnectAppPage />);
    await screen.findByRole('alert');
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Deny' })).toBeNull();
  });

  it('discards the verified return address and a pending redirect when the query changes', async () => {
    let finish!: (redirect: string) => void;
    api.approveOAuth.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
    );
    renderAt(
      `/connect${query}`,
      <>
        <Link to={query.replace('3334', '3335')}>Change address</Link>
        <ConnectAppPage />
      </>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Allow' }));
    api.getOAuthClient.mockReturnValueOnce(new Promise(() => {}));
    fireEvent.click(screen.getByRole('link', { name: 'Change address' }));
    expect(screen.queryByRole('button', { name: 'Deny' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
    await act(async () => finish('http://127.0.0.1:3334/cb?code=old'));
    expect(assign).not.toHaveBeenCalled();
  });

  it('stops a request whose return address the app never registered', async () => {
    api.getOAuthClient.mockResolvedValue({
      client_id: 'lbc_1',
      client_name: 'Claude',
      redirect_uris: ['https://other.example/cb'],
    });
    renderAt(`/connect${query}`, <ConnectAppPage />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/does not match/);
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
  });

  it('gives an incomplete link a way forward instead of a dead end', () => {
    renderAt('/connect?client_id=lbc_1', <ConnectAppPage />);
    expect(screen.getByRole('heading', { name: 'Can’t connect this app' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'AI assistant settings' }).getAttribute('href')).toBe(
      '/jobs/settings#connected-apps',
    );
    expect(screen.getByRole('link', { name: 'Go to Jobs' }).getAttribute('href')).toBe('/jobs');
  });

  it('names the page while it checks the app', () => {
    api.getOAuthClient.mockReturnValue(new Promise(() => {}));
    renderAt(`/connect${query}`, <ConnectAppPage />);
    expect(screen.getByRole('heading', { name: 'Checking the app…' })).toBeTruthy();
  });

  it('refuses back to the app with access_denied', () => {
    expect(denialUrl('http://127.0.0.1:3334/cb?x=1', 's1')).toBe(
      'http://127.0.0.1:3334/cb?x=1&error=access_denied&state=s1',
    );
  });

  it('matches dynamic loopback ports per RFC 8252 without allowing path or host changes', async () => {
    expect(redirectUriMatches(['http://127.0.0.1:3334/cb'], 'http://127.0.0.1:59123/cb')).toBe(
      true,
    );
    expect(redirectUriMatches(['http://localhost:8080/cb'], 'http://127.0.0.1:8080/cb')).toBe(
      false,
    );
    expect(redirectUriMatches(['http://127.0.0.1:3334/cb'], 'http://127.0.0.1:59123/evil')).toBe(
      false,
    );

    api.getOAuthClient.mockResolvedValue({
      client_id: 'lbc_1',
      client_name: 'Cursor',
      redirect_uris: ['http://127.0.0.1:3334/cb'],
      scopes_supported: ['jobs:read'],
    });
    renderAt(`/connect${query.replace('3334', '59123')}`, <ConnectAppPage />);
    expect(await screen.findByRole('button', { name: 'Allow' })).toBeTruthy();
  });
});

describe('JobsSettingsPage nested splat routing', () => {
  it('renders nested /jobs/settings/* subpages when mounted under Route path="settings/*"', async () => {
    render(
      <MemoryRouter initialEntries={['/jobs/settings/connections#extension']}>
        <Routes>
          <Route path="/jobs">
            <Route path="settings/*" element={<JobsSettingsPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { name: 'AI & connections' })).toBeTruthy();
  });
});
