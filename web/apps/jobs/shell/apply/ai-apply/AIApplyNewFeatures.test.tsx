/**
 * @vitest-environment happy-dom
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AIApplyModeCards } from './AIApplyEngineBar';
import { AIApplyLiveCockpit } from './AIApplyLiveCockpit';
import { AIApplyPreflightModal } from './AIApplyPreflightModal';
import { AIApplySimulatorModal } from './AIApplySimulatorModal';
import { AIApplyProofModal } from './AIApplyProofModal';
import { runStatusWord } from './AIApplyRunRow';
import * as aiApplyApi from './aiApplyApi';
import type { AIApplyRun } from './aiApplyApi';

vi.mock('./aiApplyApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./aiApplyApi')>();
  return {
    ...actual,
    getAIApplyPreflight: vi.fn().mockResolvedValue({
      ready: true,
      score: 95,
      targetJobs: 2,
      checks: [
        {
          id: '1',
          category: 'Contact',
          label: 'Applicant Name',
          passed: true,
          detail: 'Alex',
          severity: 'blocker',
        },
        {
          id: '2',
          category: 'Eligibility',
          label: 'Work Authorization',
          passed: true,
          detail: 'Yes',
          severity: 'warning',
        },
      ],
      warnings: [],
      blockers: [],
      atsCompatibility: { greenhouse: 98, workday: 90 },
      estimatedMinutes: 4,
      targetSummary: {
        total: 2,
        browserCount: 2,
        emailCount: 0,
        missingApplyUrlCount: 0,
        providers: ['greenhouse'],
      },
      creditsBalance: 15,
    }),
    simulateAIApply: vi.fn().mockResolvedValue({
      jobId: 'job-1',
      roleTitle: 'Staff Distributed Systems Engineer',
      company: 'CloudScale Systems',
      atsProvider: 'greenhouse',
      atsCompatibility: 98,
      contactMapping: { Name: 'Alex Morgan', Email: 'alex@careers.linearbits.com' },
      simulatedAnswers: [
        {
          question: 'Authorized?',
          answer: 'Yes',
          source: 'profile',
          confidence: 0.99,
          autoFill: true,
        },
      ],
      tailoredResume: 'Match score 72% → 86%',
      coverLetterDraft: 'Dear Hiring Team...',
      predictedStages: ['Inspect', 'Fill', 'Submit'],
      estimatedDuration: '1m 30s',
      confidenceScore: 0.96,
    }),
    getAIApplySubmissionProof: vi.fn().mockResolvedValue({
      runId: 'run-1',
      applicationId: 'app-1',
      profileId: 'prof-1',
      roleTitle: 'Staff Distributed Systems Engineer',
      company: 'CloudScale Systems',
      channel: 'browser',
      atsProvider: 'greenhouse',
      confirmationCode: 'GH-CONF-98214',
      confirmationUrl: 'https://boards.greenhouse.io/cloudscale/confirmation',
      confirmationSnippet: 'Thank you for applying to CloudScale Systems.',
      submittedAt: '2026-11-15T21:00:00Z',
      attempts: 1,
      stepCount: 5,
      answeredCount: 4,
      verified: true,
      proofHash: 'a1b2c3d4e5f6',
      verificationToken: 'LB-PROOF-998877',
      auditDigest:
        'Submitted Staff Distributed Systems Engineer at CloudScale Systems via greenhouse.',
    }),
    retryAIApplyRun: vi.fn().mockResolvedValue({ id: 'run-1', status: 'queued' }),
    completeAIApplyRun: vi.fn().mockResolvedValue({ id: 'run-1', status: 'submitted' }),
    cancelAIApplyRun: vi.fn().mockResolvedValue({ id: 'run-1', status: 'canceled' }),
  };
});

vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/shell/hub/auto-apply/autoApplyApi')>();
  return {
    ...actual,
    createAnswer: vi.fn().mockResolvedValue({ id: 'ans-1' }),
    suggestAnswer: vi.fn().mockResolvedValue('5 years of production Go experience.'),
  };
});
vi.mock('@jobs/shell/jobs/data/featuresApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/featuresApi')>()),
  getAIApplyATSHealth: vi.fn().mockResolvedValue({ providers: [], cooldowns: [] }),
  autofixAIApplyPreflight: vi.fn().mockResolvedValue({ ok: true, applied: 0 }),
  checkReapplyConflicts: vi.fn().mockResolvedValue({ ok: false }),
  listJobMutes: vi.fn().mockResolvedValue([]),
  upsertJobMute: vi.fn().mockResolvedValue({ ok: true }),
  deleteJobMute: vi.fn().mockResolvedValue(true),
}));

const mockRun: AIApplyRun = {
  id: 'run-1',
  applicationId: 'app-1',
  jobId: 'job-1',
  origin: 'auto',
  channel: 'browser',
  status: 'running',
  applyUrl: 'https://boards.greenhouse.io/cloudscale/jobs/12345',
  atsProvider: 'greenhouse',
  siteKey: 'greenhouse:cloudscale',
  attempts: 1,
  totalAttempts: 1,
  steps: [
    { at: '2026-11-15T21:00:00Z', step: 'open', detail: 'Greenhouse form detected' },
    { at: '2026-11-15T21:00:02Z', step: 'fill', detail: 'Filling applicant contact info' },
  ],
  creditCharged: true,
  jobTitle: 'Staff Distributed Systems Engineer',
  jobCompany: 'CloudScale Systems',
  queuedAt: '2026-11-15T20:59:00Z',
  startedAt: '2026-11-15T21:00:00Z',
  updatedAt: '2026-11-15T21:00:02Z',
};

describe('AI Apply World-Class Pipeline Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the live run on one line with its stage, Pause, and an elapsed-time live log', () => {
    const onToggle = vi.fn();
    render(
      <MemoryRouter>
        <AIApplyLiveCockpit
          activeRun={mockRun}
          queuedCount={1}
          isEngineActive={true}
          onToggleEngine={onToggle}
        />
      </MemoryRouter>,
    );

    const strip = screen.getByRole('region', { name: 'Live runner' });
    expect(within(strip).getByText('Applying now')).toBeTruthy();
    expect(within(strip).getByText('Staff Distributed Systems Engineer')).toBeTruthy();
    // One stage in words; the full stepper lives in the run inspector.
    expect(strip.textContent).toContain('Form 3/5');
    expect(within(strip).queryByRole('list')).toBeNull();

    const log = screen.getByRole('button', { name: 'Show live log' });
    expect(log.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(log);
    expect(screen.getByText(/Greenhouse form detected/)).toBeTruthy();
    expect(screen.getByText('+2.0s')).toBeTruthy();

    fireEvent.click(within(strip).getByRole('button', { name: /Pause/ }));
    expect(onToggle).toHaveBeenCalledWith(false);
  });

  it('stays idle without a live run and points at the extension setup when it is missing', () => {
    render(
      <MemoryRouter>
        <AIApplyLiveCockpit
          activeRun={null}
          queuedCount={2}
          isEngineActive={true}
          onToggleEngine={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Waiting for extension')).toBeTruthy();
    expect(screen.getByText(/^2 queued · /)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Show tab/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Set up extension' }).getAttribute('href')).toBe(
      '/jobs/apply/ai?view=setup#extension',
    );
  });

  it('words a finished run by its tracker outcome and an open run by where it stands', () => {
    const runs: AIApplyRun[] = [
      { ...mockRun, id: 'a', status: 'submitted', applicationStatus: 'interviewing' },
      { ...mockRun, id: 'b', status: 'submitted', applicationStatus: 'offer' },
      { ...mockRun, id: 'c', status: 'failed', applicationStatus: 'rejected' },
      { ...mockRun, id: 'd', status: 'canceled', applicationStatus: 'withdrawn' },
      { ...mockRun, id: 'e', status: 'submitted' },
      // An open run keeps its live word whatever the tracker says.
      { ...mockRun, id: 'f', status: 'needs_user', applicationStatus: 'rejected' },
      { ...mockRun, id: 'g', status: 'running', applicationStatus: 'interviewing' },
    ];
    expect(runs.map((run) => runStatusWord(run).label)).toEqual([
      'Interviewing',
      'Offer',
      'Rejected',
      'Withdrawn',
      'Applied',
      'Needs you',
      'Applying',
    ]);
  });

  it('tells the candidate when the preview could not use AI', async () => {
    vi.mocked(aiApplyApi.simulateAIApply).mockResolvedValueOnce({
      jobId: 'job-1',
      roleTitle: 'Staff Distributed Systems Engineer',
      company: 'CloudScale Systems',
      atsProvider: 'greenhouse',
      atsCompatibility: 98,
      contactMapping: {},
      simulatedAnswers: [],
      tailoredResume: '',
      coverLetterDraft: '',
      predictedStages: ['Inspect'],
      estimatedDuration: '1m 30s',
      confidenceScore: 0.5,
      aiUnavailable: true,
    });
    render(
      <AIApplySimulatorModal isOpen={true} onClose={vi.fn()} jobId="job-1" aiAvailable={false} />,
    );
    expect(await screen.findByText('Staff Distributed Systems Engineer')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Draft missing answers with AI' })).toHaveProperty(
      'disabled',
      true,
    );
    expect(screen.getByText(/AI isn't available right now/)).toBeTruthy();
    // The server's fixed duration guess is not shown as an estimate.
    expect(screen.queryByText(/About 1m 30s/)).toBeNull();
  });

  it('opens and displays AIApplyPreflightModal readiness checks and target channel summary', async () => {
    const onClose = vi.fn();
    render(
      <MemoryRouter>
        <AIApplyPreflightModal isOpen={true} onClose={onClose} jobIds={['job-1']} />
      </MemoryRouter>,
    );

    expect(screen.getByRole('dialog', { name: 'Pre-flight check' })).toBeTruthy();
    expect(await screen.findByText('Fix 1 blocker before AI Apply sends anything')).toBeTruthy();
    expect(screen.getByText('2 of 3 checks passed')).toBeTruthy();
    // No made-up readiness percentage or time estimate.
    expect(screen.queryByText('95%')).toBeNull();
    expect(screen.queryByText(/\bmin\b/)).toBeNull();
    expect(screen.getByText(/Employer forms may still ask for documents/)).toBeTruthy();
    expect(screen.getByText('Applicant Name')).toBeTruthy();
    expect(screen.getByText('Browser · 2')).toBeTruthy();
    // Provider names read as words; the server's fixed rating table is not a measured score.
    expect(screen.getByText('Greenhouse')).toBeTruthy();
    expect(screen.queryByText(/98%/)).toBeNull();
  });

  it('counts a long queue in full and says the breakdown covers the first few', async () => {
    const base = await vi.mocked(aiApplyApi.getAIApplyPreflight)([], []);
    vi.mocked(aiApplyApi.getAIApplyPreflight).mockResolvedValueOnce({
      ...base,
      targetJobs: 40,
      targetSummary: {
        total: 40,
        inspected: 25,
        browserCount: 25,
        emailCount: 0,
        missingApplyUrlCount: 0,
        providers: ['greenhouse'],
      },
    });
    render(
      <MemoryRouter>
        <AIApplyPreflightModal
          isOpen={true}
          onClose={vi.fn()}
          applicationIds={Array.from({ length: 40 }, (_, i) => `app-${i}`)}
        />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Fix 1 blocker before AI Apply sends anything')).toBeTruthy();
    expect(within(screen.getByText('Queued jobs').parentElement!).getByText('40')).toBeTruthy();
    expect(screen.getByText('Browser · 25')).toBeTruthy();
    expect(screen.getByText('From the first 25 of 40')).toBeTruthy();
  });

  it('opens and displays AIApplySimulatorModal dry-run details', async () => {
    const onClose = vi.fn();
    render(<AIApplySimulatorModal isOpen={true} onClose={onClose} jobId="job-1" />);

    expect(screen.getByText('Preview this application')).toBeTruthy();
    const roleText = await screen.findByText('Staff Distributed Systems Engineer');
    expect(roleText).toBeTruthy();
    expect(screen.getByText(/CloudScale Systems/)).toBeTruthy();
    expect(screen.getByText('Greenhouse')).toBeTruthy();
    expect(screen.getByText('1 answer ready')).toBeTruthy();
    expect(screen.queryByText(/compatibility|Confidence/i)).toBeNull();
  });

  it('renders AIApplyProofModal with the employer-confirmed badge, receipt id, hash, and captured confirmation details', async () => {
    const onClose = vi.fn();
    render(<AIApplyProofModal runId="run-1" isOpen={true} onClose={onClose} />);

    expect(screen.getByText('Submission proof')).toBeTruthy();
    const codeText = await screen.findByText('GH-CONF-98214');
    expect(codeText).toBeTruthy();
    expect(screen.getByText('a1b2c3d4e5f6')).toBeTruthy();
    expect(screen.getByText('LB-PROOF-998877')).toBeTruthy();
    expect(screen.getByText('https://boards.greenhouse.io/cloudscale/confirmation')).toBeTruthy();
    expect(screen.getByText('5 steps · 4 answers')).toBeTruthy();
    expect(screen.getByText('Confirmed by employer')).toBeTruthy();
    expect(screen.getByText('Greenhouse')).toBeTruthy();
    expect(screen.getByText('Download')).toBeTruthy();
    expect(screen.getByText('Copy proof')).toBeTruthy();
  });

  describe('AIApplyModeCards', () => {
    const settings = {
      mode: 'hybrid',
      autoThreshold: 80,
    } as unknown as aiApplyApi.AIApplyOverview['settings'];

    it('is one tab stop whose arrow keys move to and pick the next mode', () => {
      const onSettings = vi.fn();
      render(<AIApplyModeCards settings={settings} disabled={false} onSettings={onSettings} />);
      const radios = screen.getAllByRole('radio');
      expect(radios.map((r) => r.getAttribute('tabindex'))).toEqual(['-1', '0', '-1']);

      fireEvent.keyDown(radios[1] as HTMLElement, { key: 'ArrowRight' });
      expect(onSettings).toHaveBeenCalledWith({ mode: 'manual' });
      expect(document.activeElement).toBe(radios[2]);

      // The saved mode is still Hybrid here, so ← steps back from it.
      fireEvent.keyDown(radios[1] as HTMLElement, { key: 'ArrowLeft' });
      expect(onSettings).toHaveBeenLastCalledWith({ mode: 'auto' });
    });

    it('keeps focus on the cards and ignores picks while a save is in flight', () => {
      const onSettings = vi.fn();
      render(<AIApplyModeCards settings={settings} disabled onSettings={onSettings} />);
      const auto = screen.getByRole('radio', { name: /Auto mode/ });
      expect(auto.hasAttribute('disabled')).toBe(false);
      expect(auto.getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(auto);
      fireEvent.keyDown(auto, { key: 'ArrowDown' });
      expect(onSettings).not.toHaveBeenCalled();
    });
  });
});
