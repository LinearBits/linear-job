/**
 * @vitest-environment happy-dom
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { CompanionBridgeState } from '@jobs/shell/hub/shared/useCompanionBridge';
import { companionWeekSummary } from '@jobs/shell/hub/shared/CompanionWeekStrip';
import { AuthContext, type AuthApi } from '@/platform/session/authContext';
import { CompanionPanel } from './CompanionHeaderPill';

vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));
vi.mock('@/platform/config/siteConfigContext', () => ({
  useSiteConfig: () => ({ config: { jobs: undefined } }),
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
      aiApplyError: null,
      activeRunTitle: null,
      applyInboxAddress: null,
      capabilities: ['openJob', 'companionStats', 'themeSync'],
      companion: WEEK,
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
