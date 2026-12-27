/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { CompanionBridgeState } from '@jobs/shell/hub/shared/useCompanionBridge';
import { companionWeekSummary } from '@jobs/shell/hub/shared/CompanionWeekStrip';
import { AuthContext, type AuthApi } from '@/platform/session/authContext';
import { CompanionPanel } from './CompanionHeaderPill';

vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));
const createExtensionDevice = vi.fn();
vi.mock('@jobs/shell/hub/shared/extensionApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/hub/shared/extensionApi')>()),
  createExtensionDevice: (...args: unknown[]) => createExtensionDevice(...args),
}));
const plan = vi.hoisted(() => ({ aiApply: true }));
vi.mock('@/hooks/useEntitlements', () => ({
  useEntitlements: () => ({ can: () => plan.aiApply }),
}));
const siteConfig = vi.hoisted(() => ({ jobs: undefined as unknown }));
vi.mock('@/platform/config/siteConfigContext', () => ({
  useSiteConfig: () => ({ config: { jobs: siteConfig.jobs } }),
}));

const WEEK = {
  weekApplied: 4,
  weeklyGoal: 10,
  appliedToday: 1,
  streak: 3,
  followUpsDue: 2,
  snippets: 6,
  outbox: 0,
};

function bridgeWith(state: Partial<CompanionBridgeState>) {
  return {
    state: {
      installed: true,
      version: '0.7.0',
      connected: true,
      apiBase: null,
      appBase: null,
      aiApplyEnabled: true,
      aiApplyBusy: false,
      aiApplyPermission: true,
      aiApplyQueued: 0,
      aiApplyNeedsUser: 0,
      aiApplyActiveStep: null,
      aiApplyPausedUntil: 0,
      aiApplyPauseReason: null,
      aiApplyError: null,
      activeRunTitle: null,
      applyInboxAddress: null,
      capabilities: ['openJob', 'companionStats', 'themeSync'],
      companion: WEEK,
      connectionId: null,
      needsReconnect: false,
      accountFingerprint: null,
      accountMismatch: false,
      pairingPending: false,
      ...state,
    },
    refresh: vi.fn(),
    pairBrowser: vi.fn(),
    openSidePanel: vi.fn(),
    setAiApplyRunner: vi.fn(),
    runAiApplyNow: vi.fn(),
    focusRunTab: vi.fn(),
    openJob: vi.fn(),
    getTelemetry: vi.fn(),
    getRunSnapshot: vi.fn(),
    listJobTabs: vi.fn(),
    scanTabJobs: vi.fn(),
    importJobs: vi.fn(),
  };
}

function renderPanel(state: Partial<CompanionBridgeState>) {
  return render(
    <MemoryRouter>
      <CompanionPanel bridge={bridgeWith(state)} />
    </MemoryRouter>,
  );
}

describe('CompanionPanel week strip', () => {
  it("shows the Companion's week when it shares stats", () => {
    renderPanel({});
    const week = screen.getByRole('group', { name: 'Companion week' });
    expect(within(week).getByText('4 of 10 this week')).toBeTruthy();
    expect(within(week).getByText('+1 today')).toBeTruthy();
    expect(within(week).getByText('3-day streak')).toBeTruthy();
    expect(within(week).getByText('2 follow-ups due')).toBeTruthy();
    expect(screen.getByTestId('companion-week-progress')).toBeTruthy();
  });

  it('hides the week for an older extension that announces no capabilities', () => {
    renderPanel({ capabilities: [], companion: null });
    expect(screen.queryByRole('group', { name: 'Companion week' })).toBeNull();
    // The rest of the panel is unchanged.
    expect(screen.getByRole('button', { name: 'Run now' })).toBeTruthy();
  });

  it('hides the week until this Chrome is paired', () => {
    renderPanel({ connected: false });
    expect(screen.queryByRole('group', { name: 'Companion week' })).toBeNull();
  });

  it('words the week plainly, including the quiet cases', () => {
    expect(companionWeekSummary(WEEK)).toBe('4 of 10 this week · 3-day streak · 2 follow-ups due');
    expect(
      companionWeekSummary({ ...WEEK, weekApplied: 2, weeklyGoal: 0, streak: 0, followUpsDue: 1 }),
    ).toBe('2 this week · No streak yet · 1 follow-up due');
    expect(companionWeekSummary({ ...WEEK, followUpsDue: 0 })).toBe(
      '4 of 10 this week · 3-day streak · No follow-ups due',
    );
  });
});

describe('CompanionPanel pairing', () => {
  it('never mints the member’s extension key from an impersonated session', () => {
    const bridge = bridgeWith({ connected: false });
    render(
      <AuthContext.Provider value={{ impersonating: true } as AuthApi}>
        <MemoryRouter>
          <CompanionPanel bridge={bridge} />
        </MemoryRouter>
      </AuthContext.Provider>,
    );
    expect(screen.queryByRole('button', { name: /Pair this Chrome/ })).toBeNull();
    expect(screen.getByText('Only the member can pair Chrome with this account.')).toBeTruthy();
    expect(bridge.pairBrowser).not.toHaveBeenCalled();
  });

  it('offers pairing to the member', () => {
    renderPanel({ connected: false });
    expect(screen.getByRole('button', { name: /Pair this Chrome/ })).toBeTruthy();
  });

  it('shows Connected and hides AI Apply runner controls when AI Apply is not entitled', () => {
    renderPanel({ aiApplyEntitled: false });
    expect(screen.getByText('Connected')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Run now' })).toBeNull();
    expect(screen.getByRole('link', { name: /Open AI Apply/ })).toBeTruthy();
  });
});

describe('CompanionPanel plan', () => {
  const member = {
    isAnonymous: false,
    userId: 'member-1',
    profile: { id: 'member-1' },
  } as unknown as AuthApi;
  const renderAs = (aiApply: boolean, state: Partial<CompanionBridgeState>) => {
    plan.aiApply = aiApply;
    return render(
      <AuthContext.Provider value={member}>
        <MemoryRouter>
          <CompanionPanel bridge={bridgeWith(state)} />
        </MemoryRouter>
      </AuthContext.Provider>,
    );
  };

  it('trusts the account over an extension that last saw the old plan', () => {
    renderAs(true, { aiApplyEntitled: false, aiApplyPauseReason: 'pro', aiApplyEnabled: false });
    expect(screen.queryByText(/AI Apply · Pro/)).toBeNull();
    expect(screen.queryByText(/AI Apply requires Pro/)).toBeNull();
  });

  it('stays locked on a plan without AI Apply, whatever the extension last saw', () => {
    renderAs(false, { aiApplyEntitled: true });
    expect(screen.queryByRole('button', { name: 'Run now' })).toBeNull();
  });
});

describe('CompanionPanel AI Apply scope', () => {
  it('asks once to allow AI Apply on a Chrome paired with an older key, then turns the runner on', async () => {
    createExtensionDevice.mockReset().mockResolvedValue({
      token: 'ljx_new',
      device: { id: 'device-2', name: 'This Chrome' },
    });
    const bridge = bridgeWith({ aiApplyPauseReason: 'scope', aiApplyEnabled: false });
    bridge.pairBrowser.mockResolvedValue({});
    bridge.setAiApplyRunner.mockResolvedValue({});
    render(
      <MemoryRouter>
        <CompanionPanel bridge={bridge} />
      </MemoryRouter>,
    );

    expect(screen.getByText('Allow AI Apply')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Run now' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Allow AI Apply on this Chrome' }));

    expect(await screen.findByText('AI Apply is allowed and on in this Chrome.')).toBeTruthy();
    expect(createExtensionDevice).toHaveBeenCalledWith('This Chrome', { aiApply: true });
    expect(bridge.pairBrowser).toHaveBeenCalledWith({
      token: 'ljx_new',
      deviceName: 'This Chrome',
    });
    expect(bridge.setAiApplyRunner).toHaveBeenCalledWith(true);
  });

  it('shows the extension’s refusal of a click it did not see', async () => {
    createExtensionDevice.mockReset().mockResolvedValue({
      token: 'ljx_new',
      device: { id: 'device-2', name: 'This Chrome' },
    });
    const bridge = bridgeWith({ aiApplyPauseReason: 'scope' });
    bridge.pairBrowser.mockResolvedValue({});
    bridge.setAiApplyRunner.mockRejectedValue(new Error('Click the button again to confirm'));
    render(
      <MemoryRouter>
        <CompanionPanel bridge={bridge} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Allow AI Apply on this Chrome' }));

    expect(await screen.findByText('Click the button again to confirm')).toBeTruthy();
  });

  it('pairs from the header pill without asking for the AI Apply scope', async () => {
    createExtensionDevice.mockReset().mockResolvedValue({
      token: 'ljx_plain',
      device: { id: 'device-3', name: 'This Chrome' },
    });
    const bridge = bridgeWith({ connected: false });
    bridge.pairBrowser.mockResolvedValue({});
    render(
      <MemoryRouter>
        <CompanionPanel bridge={bridge} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Pair this Chrome/ }));

    await vi.waitFor(() => expect(bridge.pairBrowser).toHaveBeenCalled());
    expect(createExtensionDevice.mock.calls[0]).toHaveLength(1);
  });
});

describe('CompanionPanel connection problems', () => {
  afterEach(() => vi.restoreAllMocks());

  it('asks to reconnect a Companion whose key stopped working, and re-pairs on click', async () => {
    createExtensionDevice.mockReset().mockResolvedValue({
      token: 'ljx_again',
      device: { id: 'device-4', name: 'This Chrome' },
    });
    const bridge = bridgeWith({ needsReconnect: true });
    bridge.pairBrowser.mockResolvedValue({ connected: true });
    render(
      <MemoryRouter>
        <CompanionPanel bridge={bridge} />
      </MemoryRouter>,
    );

    expect(screen.getAllByText('Reconnect').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Run now' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
    await vi.waitFor(() => expect(bridge.pairBrowser).toHaveBeenCalled());
    expect(await screen.findByText('Chrome is connected.')).toBeTruthy();
  });

  it('says Chrome is paired with another account and offers no runner controls', () => {
    renderPanel({ accountMismatch: true, accountFingerprint: 'f'.repeat(32) });
    expect(screen.getByText('Other account')).toBeTruthy();
    expect(screen.getByText('Chrome is paired with another Linear Jobs account.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Run now' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Pause AI Apply/ })).toBeNull();
  });

  it('waits for the member to confirm the pairing in the Companion window, or to start again', async () => {
    createExtensionDevice.mockReset().mockResolvedValue({
      token: 'ljx_restart',
      device: { id: 'device-6', name: 'This Chrome' },
    });
    const bridge = bridgeWith({ connected: false, pairingPending: true });
    bridge.pairBrowser.mockResolvedValue({ paired: false, pendingConfirmation: true });
    render(
      <MemoryRouter>
        <CompanionPanel bridge={bridge} />
      </MemoryRouter>,
    );
    expect(screen.getByText('Confirm in Companion')).toBeTruthy();
    expect(
      screen.getByText('Confirm in the Job Companion window to finish connecting this Chrome.'),
    ).toBeTruthy();
    expect(screen.getByText(/Waiting for you to confirm in the Job Companion window/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Pair this Chrome/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
    await vi.waitFor(() => expect(bridge.pairBrowser).toHaveBeenCalledOnce());
  });

  it('says why the runner did not start when the Companion answers with the reason', async () => {
    const bridge = bridgeWith({});
    bridge.runAiApplyNow.mockResolvedValue({
      aiApply: { enabled: true, error: 'Reconnect Job Companion to Linear Jobs.' },
    });
    render(
      <MemoryRouter>
        <CompanionPanel bridge={bridge} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Run now' }));
    expect(await screen.findByText('Reconnect Job Companion to Linear Jobs.')).toBeTruthy();
  });

  it('clears the waiting notice once the member has decided in the Companion window', async () => {
    createExtensionDevice.mockReset().mockResolvedValue({
      token: 'ljx_pending',
      device: { id: 'device-5', name: 'This Chrome' },
    });
    const bridge = bridgeWith({ connected: false, pairingPending: false });
    bridge.pairBrowser.mockResolvedValue({ paired: false, pendingConfirmation: true });
    const view = render(
      <MemoryRouter>
        <CompanionPanel bridge={bridge} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Pair this Chrome/ }));
    expect(await screen.findByText(/Confirm in the Job Companion window to finish/)).toBeTruthy();

    const pending = bridgeWith({ connected: false, pairingPending: true });
    view.rerender(
      <MemoryRouter>
        <CompanionPanel bridge={pending} />
      </MemoryRouter>,
    );
    const decided = bridgeWith({ connected: true, pairingPending: false });
    view.rerender(
      <MemoryRouter>
        <CompanionPanel bridge={decided} />
      </MemoryRouter>,
    );
    expect(screen.queryByText(/Confirm in the Job Companion window/)).toBeNull();
  });

  it('links Safari to the Safari listing the operator publishes, as a supported browser', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
    );
    const safari = 'https://apps.apple.com/app/linear-job-companion/id123456789';
    siteConfig.jobs = { extensionStores: { safari } };
    try {
      renderPanel({ installed: false, connected: false });
      expect(screen.getByText('Not installed')).toBeTruthy();
      expect(screen.queryByText('Needs desktop Chrome')).toBeNull();
      expect(screen.getByRole('link', { name: /Install the extension/ }).getAttribute('href')).toBe(
        safari,
      );
      expect(screen.queryByRole('link', { name: 'Other ways to apply' })).toBeNull();
      expect(screen.getByRole('button', { name: /Already installed\? Reload/ })).toBeTruthy();
    } finally {
      siteConfig.jobs = undefined;
    }
  });

  it('offers other ways to apply instead of a Chrome store link in Safari', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
    );
    renderPanel({ installed: false, connected: false });
    expect(screen.getByText('Needs desktop Chrome')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Install the extension/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Other ways to apply' }).getAttribute('href')).toBe(
      '/jobs/apply/ai?view=setup#extension',
    );
  });
});
