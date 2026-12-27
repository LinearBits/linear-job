/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { CompanionBridgeState } from '@jobs/shell/hub/shared/useCompanionBridge';
import type { AIApplyOverview, AIApplyRun } from './aiApplyApi';
import { AIApplyAnalyticsStrip } from './AIApplyAnalyticsStrip';
import { AIApplyControlRail } from './AIApplyControlRail';
import { AIApplyQueueRail } from './AIApplyQueueRail';
import * as cockpitApi from './aiApplyCockpitApi';
import { aiApplyCountsKey } from './aiApplyCompany';
import {
  blockerGuidance,
  canPrioritizeRun,
  displayRunCompany,
  isAtsCompanyHostname,
  runRootCause,
} from './aiApplyHelpers';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeRun(overrides: Partial<AIApplyRun> = {}): AIApplyRun {
  return {
    id: 'run-1',
    applicationId: 'app-1',
    origin: 'manual',
    channel: 'browser',
    status: 'queued',
    atsProvider: 'greenhouse',
    siteKey: 'acme.greenhouse.io',
    applyUrl: 'https://boards.greenhouse.io/acme/jobs/1',
    attempts: 0,
    maxAttempts: 3,
    steps: [],
    creditCharged: false,
    queuedAt: '2026-12-16T18:00:00Z',
    updatedAt: '2026-12-16T18:00:00Z',
    jobTitle: 'Staff Engineer',
    jobCompany: 'Acme',
    ...overrides,
  };
}

function makeOverview(overrides: Partial<AIApplyOverview> = {}): AIApplyOverview {
  return {
    settings: {
      enabled: true,
      mode: 'hybrid',
      acceptRequiredConsents: false,
      autoThreshold: 80,
      reviewQueueCap: 15,
      autoTailor: true,
      dailyLimit: 20,
      reapplyCooldownDays: 30,
      reviewBeforeSubmit: true,
    },
    identity: {
      email: 'alex@careers.linearbits.com',
      username: 'alex99',
      inboxStatus: 'active',
      secretsReady: true,
    },
    runner: { connected: true, extensionVersion: '1.4.0' },
    accounts: [],
    runs: [],
    counts: { queued: 2, needs_user: 1, submitted: 5 },
    credits: { balance: 42, monthly: 200 },
    entitled: true,
    accountSites: [],
    aiAvailable: true,
    readiness: {
      ready: false,
      score: 75,
      blockersCount: 1,
      warningsCount: 1,
      answerCount: 4,
      unansweredCount: 2,
      items: [
        { id: 'resume', label: 'Primary résumé', status: 'ok', detail: 'Uploaded' },
        { id: 'credits', label: 'Credits', status: 'ok', detail: '42 credits ready' },
        { id: 'companion', label: 'Job Companion', status: 'blocker', detail: 'Not connected' },
        { id: 'ai', label: 'AI drafting', status: 'blocker', detail: 'Add an AI key in Settings' },
        { id: 'answers', label: 'Answer library', status: 'warn', detail: '2 unanswered prompts' },
      ],
    },
    ...overrides,
  };
}

const CONNECTED_BRIDGE: CompanionBridgeState = {
  installed: true,
  connected: true,
  extensionVersion: '1.4.0',
  aiApplyEnabled: true,
  aiApplyBusy: false,
  aiApplyActiveRun: null,
};

describe('AIApplyQueueRail', () => {
  it('supports batch checkbox selection, prioritization, cancellation, and search filtering', () => {
    const runA = makeRun({
      id: 'r-a',
      jobTitle: 'Backend Engineer',
      jobCompany: 'Stripe',
      status: 'queued',
    });
    const runB = makeRun({
      id: 'r-b',
      jobTitle: 'Platform Engineer',
      jobCompany: 'Linear',
      status: 'needs_user',
      reason: 'captcha',
    });
    const onBatchAction = vi.fn();
    const onToggleCheck = vi.fn();
    const onSelectAllChecked = vi.fn();
    const onClearChecked = vi.fn();
    const onPrioritizeRun = vi.fn();

    render(
      <AIApplyQueueRail
        runs={[runA, runB]}
        allActiveCount={2}
        activeTotal={2}
        emailReviews={[]}
        selectedRunId="r-a"
        selectedEmailReviewId={null}
        filter="all"
        busy={null}
        now={Date.parse('2026-12-16T18:05:00Z')}
        activeLimit={100}
        activeBusy={false}
        activeError=""
        maxVisibleActive={300}
        activePageSize={50}
        checkedIds={new Set(['r-a', 'r-b'])}
        onToggleCheck={onToggleCheck}
        onSelectAllChecked={onSelectAllChecked}
        onClearChecked={onClearChecked}
        onBatchAction={onBatchAction}
        onPrioritizeRun={onPrioritizeRun}
        onSetFilter={vi.fn()}
        onSelectRun={vi.fn()}
        onSelectEmailReview={vi.fn()}
        onRunAction={vi.fn()}
        onViewProof={vi.fn()}
        onLoadMore={vi.fn()}
        onRetryActive={vi.fn()}
      />,
    );

    const toolbar = screen.getByRole('toolbar', { name: 'Bulk queue actions' });
    expect(within(toolbar).getByText('2 sel')).toBeTruthy();

    fireEvent.click(within(toolbar).getByRole('button', { name: 'Top' }));
    expect(onBatchAction).toHaveBeenCalledWith('prioritize', ['r-a', 'r-b']);

    fireEvent.click(within(toolbar).getByRole('button', { name: 'Cancel' }));
    expect(onBatchAction).toHaveBeenCalledWith('cancel', ['r-a', 'r-b']);

    fireEvent.click(within(toolbar).getByRole('button', { name: 'Clear' }));
    expect(onClearChecked).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByRole('searchbox', { name: 'Filter queue' }), {
      target: { value: 'Stripe' },
    });
    expect(screen.getByText('Backend Engineer')).toBeTruthy();
    expect(screen.queryByText('Platform Engineer')).toBeNull();
  });
});

describe('AIApplyQueueRail footer', () => {
  it('counts every loaded run, not only the ones the status filter shows', () => {
    const rail = (allActiveCount: number, activeTotal: number) => (
      <AIApplyQueueRail
        runs={[makeRun()]}
        allActiveCount={allActiveCount}
        activeTotal={activeTotal}
        emailReviews={[]}
        selectedRunId={null}
        selectedEmailReviewId={null}
        filter="queued"
        busy={null}
        now={Date.parse('2026-12-16T18:05:00Z')}
        activeLimit={100}
        activeBusy={false}
        activeError=""
        maxVisibleActive={300}
        activePageSize={50}
        checkedIds={new Set()}
        onToggleCheck={vi.fn()}
        onSelectAllChecked={vi.fn()}
        onClearChecked={vi.fn()}
        onBatchAction={vi.fn()}
        onPrioritizeRun={vi.fn()}
        onSetFilter={vi.fn()}
        onSelectRun={vi.fn()}
        onSelectEmailReview={vi.fn()}
        onRunAction={vi.fn()}
        onViewProof={vi.fn()}
        onLoadMore={vi.fn()}
        onRetryActive={vi.fn()}
      />
    );
    const view = render(rail(3, 3));
    expect(screen.queryByText(/active applications$/)).toBeNull();
    view.rerender(rail(100, 130));
    expect(screen.getByText('Showing 100 of 130 active applications')).toBeTruthy();
  });

  it('offers Move to top only for a queued run the browser sends', () => {
    expect(canPrioritizeRun(makeRun())).toBe(true);
    expect(canPrioritizeRun(makeRun({ channel: 'email' }))).toBe(false);
    expect(canPrioritizeRun(makeRun({ status: 'needs_user' }))).toBe(false);
  });
});

describe('AIApplyControlRail', () => {
  it('asks to reconnect a Companion whose key stopped working', () => {
    render(
      <MemoryRouter>
        <AIApplyControlRail
          overview={makeOverview()}
          bridgeState={{ ...CONNECTED_BRIDGE, needsReconnect: true }}
          busy={false}
          onSettings={vi.fn()}
          onToggleBrowserRunner={vi.fn()}
          onOpenPreflight={vi.fn()}
          onOpenSetup={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.queryByText('Connected & runner on')).toBeNull();
    expect(screen.getByText('Job Companion needs to reconnect')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Reconnect' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pause Chrome' })).toBeNull();
  });

  it('renders everyday automation controls, guardrails, and merges live companion readiness', () => {
    const onSettings = vi.fn();
    const onToggleBrowserRunner = vi.fn();
    render(
      <MemoryRouter>
        <AIApplyControlRail
          overview={makeOverview()}
          bridgeState={CONNECTED_BRIDGE}
          busy={false}
          onSettings={onSettings}
          onToggleBrowserRunner={onToggleBrowserRunner}
          onOpenPreflight={vi.fn()}
          onOpenSetup={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('alex@careers.linearbits.com')).toBeTruthy();
    expect(screen.getByText('Add an AI key in Settings')).toBeTruthy();
    // Live bridge state upgrades server-reported companion blocker to ok.
    expect(screen.getByText('Connected & runner on')).toBeTruthy();

    // Jobs are always picked by the member: no mode, threshold or review cap to set.
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByRole('combobox', { name: /threshold|queue cap/i })).toBeNull();
    expect(screen.getByText(/^You pick the jobs\./)).toBeTruthy();

    fireEvent.click(screen.getByRole('switch', { name: /Review answers before Submit/i }));
    expect(onSettings).toHaveBeenCalledWith({ reviewBeforeSubmit: false });

    fireEvent.click(
      screen.getByRole('switch', { name: /Tailor my résumé for every application/i }),
    );
    expect(onSettings).toHaveBeenCalledWith({ autoTailor: false });
  });
});

describe('AIApplyAnalyticsStrip', () => {
  it('loads conversion funnel metrics and switches windows cleanly', async () => {
    const spy = vi.spyOn(cockpitApi, 'getAIApplyAnalytics').mockResolvedValue({
      window: '30d',
      funnel: {
        totalRuns: 20,
        queued: 2,
        running: 0,
        needsUser: 1,
        submitted: 15,
        failed: 2,
        canceled: 0,
        replies: 4,
        interviews: 2,
        offers: 1,
      },
      rates: { submitRate: 88, replyRate: 27, interviewRate: 13, offerRate: 7 },
      avgSubmitSeconds: 65,
      estimatedMinutesSaved: 180,
      dailyVelocity: [{ date: '2026-12-16', submitted: 5, failed: 0, needsUser: 0, queued: 1 }],
      byAts: [
        {
          atsProvider: 'greenhouse',
          label: 'Greenhouse',
          total: 10,
          submitted: 9,
          failed: 1,
          needsUser: 0,
          successRate: 90,
        },
      ],
      topBlockers: [{ reason: 'captcha', label: 'CAPTCHA', count: 2 }],
    });

    render(<AIApplyAnalyticsStrip />);
    expect(await screen.findByText('88% pass')).toBeTruthy();
    expect(screen.getByText('15')).toBeTruthy();
    expect(screen.getByText(/Greenhouse/)).toBeTruthy();
    expect(screen.getByText(/3\.0h/)).toBeTruthy();
    expect(screen.getByText('Top blockers')).toBeTruthy();
    expect(screen.getByText('CAPTCHA')).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: '7d' }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith('7d', expect.any(AbortSignal)));
  });

  it('keeps the window switcher mounted on empty windows so the user is not trapped', async () => {
    const emptyAnalytics: cockpitApi.AIApplyAnalytics = {
      window: '7d',
      funnel: {
        totalRuns: 0,
        queued: 0,
        running: 0,
        needsUser: 0,
        submitted: 0,
        failed: 0,
        canceled: 0,
        replies: 0,
        interviews: 0,
        offers: 0,
      },
      rates: { submitRate: 0, replyRate: 0, interviewRate: 0, offerRate: 0 },
      estimatedMinutesSaved: 0,
      dailyVelocity: [],
      byAts: [],
      topBlockers: [],
    };
    const populatedAnalytics: cockpitApi.AIApplyAnalytics = {
      ...emptyAnalytics,
      window: '30d',
      funnel: { ...emptyAnalytics.funnel, totalRuns: 10, submitted: 9, failed: 1 },
      rates: { submitRate: 90, replyRate: 0, interviewRate: 0, offerRate: 0 },
      estimatedMinutesSaved: 72,
    };

    const spy = vi
      .spyOn(cockpitApi, 'getAIApplyAnalytics')
      .mockResolvedValueOnce(populatedAnalytics)
      .mockResolvedValueOnce(emptyAnalytics)
      .mockResolvedValueOnce(populatedAnalytics);

    render(<AIApplyAnalyticsStrip />);
    expect(await screen.findByText('90% pass')).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: '7d' }));
    expect(await screen.findByText(/No AI Apply runs in this window yet/i)).toBeTruthy();
    expect(screen.getByRole('radio', { name: '30d' })).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: '30d' }));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(3));
    expect(await screen.findByText('90% pass')).toBeTruthy();
  });

  it('renders an inline error alert with a Retry action when analytics fail to load', async () => {
    const okAnalytics: cockpitApi.AIApplyAnalytics = {
      window: '30d',
      funnel: {
        totalRuns: 5,
        queued: 1,
        running: 0,
        needsUser: 0,
        submitted: 4,
        failed: 0,
        canceled: 0,
        replies: 1,
        interviews: 0,
        offers: 0,
      },
      rates: { submitRate: 100, replyRate: 25, interviewRate: 0, offerRate: 0 },
      estimatedMinutesSaved: 32,
      dailyVelocity: [],
      byAts: [],
      topBlockers: [],
    };
    const spy = vi
      .spyOn(cockpitApi, 'getAIApplyAnalytics')
      .mockRejectedValueOnce(new Error('Analytics timeout'))
      .mockResolvedValueOnce(okAnalytics);

    render(<AIApplyAnalyticsStrip />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Analytics timeout');
    expect(screen.getByRole('radio', { name: '7d' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('100% pass')).toBeTruthy();
  });

  it('shows failed sublabel, queued tooltip, and semantic velocity bar tones', async () => {
    vi.spyOn(cockpitApi, 'getAIApplyAnalytics').mockResolvedValue({
      window: '30d',
      funnel: {
        totalRuns: 2,
        queued: 0,
        running: 0,
        needsUser: 0,
        submitted: 0,
        failed: 2,
        canceled: 0,
        replies: 0,
        interviews: 0,
        offers: 0,
      },
      rates: { submitRate: 0, replyRate: 0, interviewRate: 0, offerRate: 0 },
      estimatedMinutesSaved: 0,
      dailyVelocity: [
        { date: '2026-12-01', submitted: 0, failed: 2, needsUser: 0, queued: 1 },
        { date: '2026-12-02', submitted: 0, failed: 0, needsUser: 0, queued: 0 },
      ],
      byAts: [
        {
          atsProvider: 'greenhouse',
          label: 'Greenhouse',
          total: 1,
          submitted: 0,
          failed: 1,
          needsUser: 0,
          successRate: 0,
        },
      ],
      topBlockers: [
        {
          reason: 'expired after waiting 14 days for you',
          label: 'Expired after 14d',
          count: 2,
        },
      ],
    });

    render(<AIApplyAnalyticsStrip />);
    expect(await screen.findByText('2 failed')).toBeTruthy();
    expect(screen.getByText('Expired after 14d')).toBeTruthy();
    expect(screen.getByText('2', { selector: 'li span.font-mono' })).toBeTruthy();
    const failedBar = screen.getByTitle('2026-12-01: 2 failed · 1 queued');
    expect(failedBar.getAttribute('data-tone')).toBe('failed');
    const emptyBar = screen.getByTitle('2026-12-02: no runs');
    expect(emptyBar.getAttribute('data-tone')).toBe('empty');
  });
});

describe('displayRunCompany and expired-run inspector guidance', () => {
  it('recovers employer names from ATS hostnames without touching dotted company names', () => {
    expect(isAtsCompanyHostname('job-boards.greenhouse.io')).toBe(true);
    expect(isAtsCompanyHostname('Programmers.io')).toBe(false);
    expect(isAtsCompanyHostname('Workday')).toBe(false);
    expect(
      displayRunCompany(
        'job-boards.greenhouse.io',
        'job-boards.greenhouse.io',
        'https://job-boards.greenhouse.io/northbeam/jobs/12345',
      ),
    ).toBe('Northbeam');
    expect(
      displayRunCompany(
        '',
        'job-boards.greenhouse.io',
        'https://boards.greenhouse.io/embed/job_app?for=northbeam&token=42',
      ),
    ).toBe('Northbeam');
    expect(displayRunCompany('job-boards.greenhouse.io', '', '')).toBe('');
    expect(displayRunCompany('Programmers.io', '', 'https://apply.j-vers.com/1')).toBe(
      'Programmers.io',
    );
    expect(displayRunCompany('app.dover.io', '', 'https://app.dover.io/apply/linear/job-1')).toBe(
      'Linear',
    );
    expect(
      displayRunCompany('comeet.com', '', 'https://www.comeet.com/jobs/acme/north-beam/123'),
    ).toBe('North Beam');
    expect(aiApplyCountsKey({ failed: 2, queued: 0 })).toBe(
      aiApplyCountsKey({ queued: 0, failed: 2, running: 0 }),
    );
  });

  it('gives expired waiting runs accurate root-cause and guidance copy', () => {
    const expired = makeRun({
      status: 'failed',
      reason: 'expired after waiting 14 days for you',
    });
    expect(runRootCause(expired).label).toBe('Expired while waiting for you');
    expect(blockerGuidance(expired).actionHint).toMatch(/freed its credit/i);
  });

  it('names the real reason a run stopped', () => {
    expect(runRootCause(makeRun({ status: 'needs_user', reason: 'signature' })).label).toBe(
      'Your signature',
    );
    expect(runRootCause(makeRun({ status: 'failed', reason: 'posting-closed' })).label).toBe(
      'The job is closed',
    );
    for (const reason of ['blocked', 'rate-limited']) {
      expect(blockerGuidance(makeRun({ status: 'failed', reason })).actionHint).toBe(
        'Open the employer site and apply there, then mark the job as applied in your tracker. Or try again later.',
      );
      expect(blockerGuidance(makeRun({ status: 'needs_user', reason })).actionHint).toBe(
        'Open the employer site and apply there, then choose “I finished it”.',
      );
    }
  });
});
