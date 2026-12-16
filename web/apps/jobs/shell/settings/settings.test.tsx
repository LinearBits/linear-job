/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter } from 'react-router-dom';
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
  useAuth: () => ({ loading: false, impersonating: auth.impersonating }),
  useAuthOptional: () => ({ profile: { email: 'me@example.com' } }),
}));
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));
const goalApi = vi.hoisted(() => ({ updateWeeklyGoal: vi.fn() }));
vi.mock('@jobs/shell/jobs/data/jobsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/jobsApi')>()),
  updateWeeklyGoal: goalApi.updateWeeklyGoal,
}));
vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => ({ push: vi.fn() }) }));
vi.mock('@/surfaces/account/profile/JobsNotificationPreferencesSection', () => ({
  JobsNotificationPreferencesSection: () => <div>Notification preferences</div>,
}));
vi.mock('@jobs/shell/pipeline/inbox/MailForwardingMenu', () => ({
  MailForwardingMenu: () => <button type="button">Forwarding</button>,
}));
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => ({
  getApplyInboxHealth: vi.fn(async () => ({ address: 'sam@careers.linearbits.com' })),
}));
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

import { ConnectAppPage, denialUrl } from './ConnectAppPage';
import { JobsSettingsPage } from './JobsSettingsPage';
import { SettingsLayout } from './SettingsLayout';
import { getApplyInboxHealth } from '@jobs/shell/hub/auto-apply/autoApplyApi';

function renderAt(path: string, ui: React.ReactElement) {
  return render(<MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>);
}

describe('Jobs settings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
    renderAt('/jobs/settings', <JobsSettingsPage />);
    expect(await screen.findByText(/Your apply inbox is not ready/)).toBeTruthy();
    expect(screen.getByLabelText('Your apply address')).toBeTruthy();
  });

  it('distinguishes a failed health check from an unallocated address, and retries it', async () => {
    vi.mocked(getApplyInboxHealth).mockRejectedValueOnce(new Error('offline'));
    renderAt('/jobs/settings', <JobsSettingsPage />);
    const failure = await screen.findByText(/Could not check your apply inbox/);
    expect(screen.queryByText(/Your apply address appears once/)).toBeNull();
    // A Retry in place, not "reload the page".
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
    renderAt('/jobs/settings', <JobsSettingsPage />);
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
    renderAt('/jobs/settings', <JobsSettingsPage />);
    expect(await screen.findByText(/Your apply address appears once/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Contact support' })).toBeNull();
  });

  it('retries connected assistants that failed to load', async () => {
    api.listConnectedApps.mockRejectedValueOnce(new Error('down'));
    renderAt('/jobs/settings', <JobsSettingsPage />);
    const alert = await screen.findByText('Could not load your connected assistants.');
    fireEvent.click(
      within(alert.closest('[role="alert"]')!).getByRole('button', { name: 'Retry' }),
    );
    expect(await screen.findByRole('list', { name: 'Connected assistants' })).toBeTruthy();
    expect(api.listConnectedApps).toHaveBeenCalledTimes(2);
  });

  it('lists connected assistants with the server address and disconnects one', async () => {
    renderAt('/jobs/settings', <JobsSettingsPage />);
    expect(((await screen.findByLabelText('MCP server address')) as HTMLInputElement).value).toBe(
      'https://linearbits.com/api/mcp',
    );
    const list = await screen.findByRole('list', { name: 'Connected assistants' });
    expect(within(list).getByText('Read Jobs · Act in Jobs')).toBeTruthy();
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal('confirm', confirm);
    fireEvent.click(within(list).getByRole('button', { name: 'Disconnect Claude' }));
    expect(api.disconnectApp).not.toHaveBeenCalled();
    fireEvent.click(within(list).getByRole('button', { name: 'Disconnect Claude' }));
    expect(confirm).toHaveBeenCalledTimes(2);
    await waitFor(() =>
      expect(screen.queryByRole('list', { name: 'Connected assistants' })).toBeNull(),
    );
    expect(api.disconnectApp).toHaveBeenCalledWith('lbc_1');
    expect(screen.getByText('No assistants connected yet.')).toBeTruthy();
    expect(((await screen.findByLabelText('Your apply address')) as HTMLInputElement).value).toBe(
      'sam@careers.linearbits.com',
    );
  });

  it('lists only the permissions each assistant actually holds', async () => {
    api.listConnectedApps.mockResolvedValueOnce({
      apps: [
        { clientId: 'a', clientName: 'Study', scopes: ['learn:read'] },
        { clientId: 'b', clientName: 'Work', scopes: ['workspace:read', 'erp:read'] },
      ],
    });
    renderAt('/jobs/settings', <JobsSettingsPage />);
    const list = within(await screen.findByRole('list', { name: 'Connected assistants' }));
    expect(list.getByText('Read Learn')).toBeTruthy();
    expect(list.getByText('Search workspace titles · Read ERP')).toBeTruthy();
    expect(list.queryByText(/Read Jobs/)).toBeNull();
  });

  it('links Telegram with a code, then edits the summary hour', async () => {
    api.createTelegramLinkCode.mockResolvedValue({
      code: 'ABCD2345',
      expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      deepLink: 'https://t.me/LinearBitsJobsBot?start=ABCD2345',
    });
    const tab = { location: { href: '' }, close: vi.fn() };
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    renderAt('/jobs/settings', <JobsSettingsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Link Telegram' }));
    const open = await screen.findByRole('link', { name: 'Open Telegram' });
    expect(openSpy).toHaveBeenCalledWith('', 'linearbits_telegram');
    expect(tab.location.href).toBe('https://t.me/LinearBitsJobsBot?start=ABCD2345');
    openSpy.mockRestore();
    expect(open.getAttribute('href')).toBe('https://t.me/LinearBitsJobsBot?start=ABCD2345');
    expect(screen.getByText('/start ABCD2345')).toBeTruthy();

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
      renderAt('/jobs/settings', <JobsSettingsPage />);
      fireEvent.click(await screen.findByRole('button', { name: 'Link Telegram' }));
      // The label flips when the code lands; `busy` clears a microtask later.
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
      renderAt('/jobs/settings', <JobsSettingsPage />);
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
    renderAt('/jobs/settings', <JobsSettingsPage />);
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
      renderAt('/jobs/settings', <JobsSettingsPage />);
      fireEvent.click(await screen.findByRole('button', { name: /Add to Claude/ }));
      expect(screen.getByRole('link', { name: 'Open Claude settings' }).getAttribute('href')).toBe(
        'https://claude.ai/settings/connectors',
      );
    } finally {
      open.mockRestore();
    }
  });

  it('keeps an assistant disabled while its own disconnect is pending', async () => {
    vi.stubGlobal('confirm', vi.fn().mockReturnValue(true));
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
      renderAt('/jobs/settings', <JobsSettingsPage />);
      const first = await screen.findByRole<HTMLButtonElement>('button', {
        name: 'Disconnect Assistant A',
      });
      fireEvent.click(first);
      fireEvent.click(screen.getByRole('button', { name: 'Disconnect Assistant B' }));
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
    renderAt('/jobs/settings', <JobsSettingsPage />);
    const group = await screen.findByRole('group', { name: 'AI providers' });
    fireEvent.click(within(group).getByRole('button', { name: /Groq/ }));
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

  it('offers the exports as downloads', async () => {
    renderAt('/jobs/settings', <JobsSettingsPage />);
    // The three exports sit in one "Download your data" menu.
    fireEvent.click(await screen.findByRole('button', { name: /Download your data/ }));
    const mail = await screen.findByRole('link', { name: /Apply inbox mail · CSV/ });
    expect(mail.getAttribute('href')).toMatch(/\/api\/jobs\/mail\/export$/);
    expect(mail.getAttribute('download')).toBe('apply-inbox.csv');
  });

  it('keeps the member’s mail export and forwarding out of an impersonated session', async () => {
    auth.impersonating = true;
    renderAt('/jobs/settings', <JobsSettingsPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Download your data/ }));
    expect(await screen.findByRole('link', { name: /Applications · CSV/ })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Apply inbox mail/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Forwarding' })).toBeNull();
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
    renderAt('/jobs/settings', <JobsSettingsPage />);
    // The hand-off stays folded until a provider is picked; its tile opens the key page.
    const group = await screen.findByRole('group', { name: 'AI providers' });
    expect(screen.queryByRole('button', { name: /^Open OpenAI Platform/i })).toBeNull();
    fireEvent.click(within(group).getByRole('button', { name: /OpenAI/ }));
    expect(openSpy).toHaveBeenCalledWith(
      'https://platform.openai.com/api-keys',
      'linearbits_ai_key_openai',
    );

    const input = screen.getByLabelText('OpenAI API key') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '"sk-ant-test-key-1234567890"' } });
    expect(screen.getByText(/Detected Anthropic key prefix/i)).toBeTruthy();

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
    renderAt('/jobs/settings', <JobsSettingsPage />);
    const select = await screen.findByLabelText('AI Apply provider');
    fireEvent.change(select, { target: { value: 'anthropic' } });
    await waitFor(() =>
      expect(integrationsApi.updateAIFeatureRoutes).toHaveBeenCalledWith({
        apply: expect.objectContaining({ provider: 'anthropic' }),
      }),
    );
  });

  it('navigates to visible settings sections without losing the workspace URL', async () => {
    renderAt('/jobs/settings?from=setup#notifications', <JobsSettingsPage />);
    const nav = screen.getByRole('navigation', { name: 'Settings sections' });
    for (const link of within(nav).getAllByRole('link')) {
      expect(document.getElementById((link as HTMLAnchorElement).hash.slice(1))).toBeTruthy();
    }
    const notifications = within(nav).getByRole('link', { name: 'Notifications' });
    expect(notifications.getAttribute('aria-current')).toBe('location');
    const prefs = within(nav).getByRole('link', { name: 'Search preferences' });
    expect(prefs.getAttribute('href')).toBe('/jobs/settings?from=setup#workspace-prefs');
    fireEvent.click(prefs);
    await waitFor(() => expect(prefs.getAttribute('aria-current')).toBe('location'));
    expect(notifications.hasAttribute('aria-current')).toBe(false);
    expect(document.activeElement?.id).toBe('workspace-prefs');
  });

  it('finds grouped settings by their terms while keeping settings forms mounted', async () => {
    renderAt('/jobs/settings?from=setup', <JobsSettingsPage />);
    const nav = within(screen.getByRole('navigation', { name: 'Settings sections' }));
    const search = screen.getByRole('searchbox', { name: 'Find a settings section' });
    const workspace = await screen.findByTestId('settings-workspace-prefs');
    expect(nav.getByRole('group', { name: 'Connections' })).toBeTruthy();
    fireEvent.change(search, { target: { value: 'mcp chatgpt' } });
    expect(nav.getAllByRole('link').map((link) => link.textContent)).toEqual(['AI assistants']);
    expect(screen.getByTestId('settings-workspace-prefs')).toBe(workspace);
    fireEvent.click(nav.getByRole('link', { name: 'AI assistants' }));
    expect(document.activeElement?.id).toBe('connected-apps');
  });

  it('finds and saves Pipeline rules from General settings', async () => {
    renderAt('/jobs/settings?from=setup', <JobsSettingsPage />);
    const input = screen.getByRole('searchbox', { name: 'Find a settings section' });
    fireEvent.change(input, { target: { value: 'quiet days' } });
    const link = screen.getByRole('link', { name: 'Pipeline rules' });
    expect(link.getAttribute('href')).toBe('/jobs/settings?from=setup#pipeline-rules');
    fireEvent.click(link);
    expect(document.activeElement?.id).toBe('pipeline-rules');
    const card = within(screen.getByRole('region', { name: 'Pipeline rules' }));
    const days = card.getByRole<HTMLInputElement>('spinbutton', {
      name: 'Days without meaningful activity',
    });
    await waitFor(() => expect(days.disabled).toBe(false));
    fireEvent.change(days, { target: { value: '45' } });
    fireEvent.click(card.getByRole('button', { name: 'Save rules' }));
    await waitFor(() =>
      expect(pipelinePolicy).toHaveBeenCalledWith('/api/jobs/pipeline/policy', {
        method: 'PUT',
        body: JSON.stringify({ autoClose: true, noResponseDays: 45 }),
      }),
    );
  });

  it('keeps Pipeline rules out of impersonated Settings sessions', async () => {
    auth.impersonating = true;
    renderAt('/jobs/settings#pipeline-rules', <JobsSettingsPage />);
    await screen.findByTestId('settings-workspace-prefs');
    expect(screen.queryByRole('link', { name: 'Pipeline rules' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Pipeline rules' })).toBeNull();
    expect(pipelinePolicy).not.toHaveBeenCalled();
  });

  it('updates the anchor offset when the sticky section rail changes height', () => {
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

  it('updates weekly application target and unhides hidden companies in workspace preferences', async () => {
    window.localStorage.setItem(
      'linearbits:jobs:ui-prefs:v1',
      JSON.stringify({ hiddenCompanies: ['globex', 'initech'], weeklyGoal: 7 }),
    );
    renderAt('/jobs/settings', <JobsSettingsPage />);
    const card = await screen.findByTestId('settings-workspace-prefs');
    const goalSelect = within(card).getByLabelText(
      'Weekly application target',
    ) as HTMLSelectElement;
    expect(goalSelect.value).toBe('7');
    fireEvent.change(goalSelect, { target: { value: '15' } });
    expect(goalSelect.value).toBe('15');
    expect(goalApi.updateWeeklyGoal).toHaveBeenCalledWith(15);

    const unhideBtn = within(card).getByRole('button', { name: 'Unhide all companies (2)' });
    fireEvent.click(unhideBtn);
    expect(within(card).queryByRole('button', { name: /Unhide all companies/ })).toBeNull();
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
});
