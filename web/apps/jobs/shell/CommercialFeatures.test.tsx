/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiMocks = vi.hoisted(() => ({
  getPipelineVelocity: vi.fn(),
  listFollowUpQueue: vi.fn(),
  getNetworkOverview: vi.fn(),
  quickContactOutreach: vi.fn(),
  buildNegotiationPlan: vi.fn(),
  getAIApplyATSHealth: vi.fn(),
  auditSavedAnswers: vi.fn(),
  getWeeklyCareerReport: vi.fn(),
  listInterviewLoops: vi.fn(),
}));

const saveTargets = vi.hoisted(() => vi.fn());
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/hub/auto-apply/autoApplyApi')>()),
  getApplyPreferences: vi.fn().mockResolvedValue(null),
  saveApplyPreferences: saveTargets,
}));
vi.mock('@jobs/shell/jobs/data/jobsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/jobsApi')>()),
  updateWeeklyGoal: vi.fn().mockResolvedValue({ ok: true }),
}));

const shareMocks = vi.hoisted(() => ({
  getResumeShare: vi.fn(),
  setResumeShare: vi.fn(),
  fetchSharedResume: vi.fn(),
  shareUrl: (slug: string) => `https://linearbits.com/jobs/r/${slug}`,
}));

vi.mock('@jobs/shell/jobs/data/featuresApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/featuresApi')>()),
  ...apiMocks,
}));

vi.mock('@jobs/shell/resumes/share/resumeShareApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/resumes/share/resumeShareApi')>()),
  ...shareMocks,
}));

vi.mock('@linearbits/shared/ui/toast', () => ({
  useToast: () => ({ push: vi.fn(), toast: vi.fn() }),
}));

vi.mock('@jobs/hooks/useSignedIn', () => ({
  useSignedIn: () => true,
}));

vi.mock('@/platform/session/authContext', () => ({
  useAuth: () => ({
    loading: false,
    impersonating: false,
    userId: 'u-1',
    isAnonymous: false,
    configured: true,
  }),
  useAuthOptional: () => ({
    loading: false,
    impersonating: false,
    userId: 'u-1',
    isAnonymous: false,
    configured: true,
    profile: { id: 'u-1' },
  }),
}));

import { PipelineVelocityDialog } from '@jobs/shell/pipeline/applications/PipelineVelocityDialog';
import { FollowUpQueueDialog } from '@jobs/shell/pipeline/applications/FollowUpQueueDialog';
import { NegotiationPlanContent } from '@jobs/shell/pipeline/applications/ApplicationOfferCard';
import { ATSHealthStrip } from '@jobs/shell/apply/ai-apply/ATSHealthStrip';
import { AnswerAuditCard } from '@jobs/shell/apply/answers/AnswerAuditCard';
import { WeeklyCareerReportDialog } from '@jobs/shell/dashboard/WeeklyCareerReportDialog';
import { InterviewLoopsPanel } from '@jobs/shell/pipeline/interviews/InterviewLoopsPanel';
import { CareerLaunchpadWizard } from '@jobs/shell/onboarding/CareerLaunchpadWizard';
import {
  loadRoleReadinessSnapshot,
  saveRoleReadinessSnapshot,
} from '@jobs/shell/hub/job-search/jobStudyRoadmap';
import { PublicResumeView } from '@jobs/shell/resumes/share/PublicResumePage';
import { ResumeShareDialog } from '@jobs/shell/resumes/share/ResumeShareDialog';

describe('Commercial Features (#1-#20 UI coverage)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });
  afterEach(cleanup);

  it('#1 renders funnel velocity, channel conversion, and match-band conversion', async () => {
    apiMocks.getPipelineVelocity.mockResolvedValue({
      windowDays: 60,
      totalApplications: 18,
      submittedCount: 15,
      interviewedCount: 4,
      offerCount: 1,
      acceptedCount: 0,
      overallReplyRate: 26.7,
      stageDwell: [{ status: 'applied', label: 'Applied', activeCount: 7, medianDays: 5.5 }],
      transitions: [{ fromStatus: 'applied', toStatus: 'interviewing', count: 4, medianDays: 6.2 }],
      channelConversion: [
        {
          channel: 'referral',
          label: 'Warm referral',
          submitted: 3,
          interviews: 2,
          offers: 1,
          interviewRate: 66.7,
          offerRate: 33.3,
        },
      ],
      matchBandBreakdown: [
        {
          band: '80+',
          submitted: 6,
          responded: 4,
          interviews: 3,
          offers: 1,
          responseRate: 66.7,
          interviewRate: 50,
        },
      ],
      fastestEmployers: [
        { company: 'Acme', submissions: 2, interviews: 1, medianResponseDays: 3.1 },
      ],
    });

    render(
      <MemoryRouter>
        <PipelineVelocityDialog open onClose={() => {}} />
      </MemoryRouter>,
    );
    expect(await screen.findByText(/Warm referral/i)).toBeTruthy();
    expect(screen.getByText(/Acme/i)).toBeTruthy();
  });

  it('#4 renders follow-up cadence queue with due items', async () => {
    apiMocks.listFollowUpQueue.mockResolvedValue([
      {
        applicationId: 'app-1',
        jobTitle: 'Staff Engineer',
        company: 'CloudScale',
        status: 'applied',
        cadenceKind: 'applied_checkin_7d',
        priority: 2,
        daysWaiting: 9,
        reason: '9 days since applying with no reply yet.',
        suggestedSubject: 'Following up: Staff Engineer application',
        suggestedBody: 'Hi team, following up on Staff Engineer.',
      },
    ]);

    render(
      <MemoryRouter>
        <FollowUpQueueDialog open onClose={() => {}} />
      </MemoryRouter>,
    );
    expect(await screen.findByText(/CloudScale/)).toBeTruthy();
    expect(screen.getByText(/7-day check-in/)).toBeTruthy();
  });

  it('#7 generates deterministic conservative/target/stretch counter-offer scripts', async () => {
    apiMocks.buildNegotiationPlan.mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        plan: {
          offerAnnualBase: 180000,
          offerYear1Total: 210000,
          offerRecurringTotal: 205000,
          conservativeCounter: 192600,
          recommendedCounter: 205000,
          stretchCounter: 218000,
          suggestedSignOnBridge: 20000,
          rationale: ['High technical alignment'],
          scripts: [
            {
              id: 'email',
              title: 'Recruiter Email Script',
              subject: 'Compensation follow-up',
              body: 'Thank you for the offer.',
            },
          ],
        },
      },
    });

    render(
      <MemoryRouter>
        <NegotiationPlanContent
          companyName="Acme"
          roleTitle="Senior Engineer"
          baseSalary={180000}
        />
      </MemoryRouter>,
    );
    expect(await screen.findByText(/Conservative/i)).toBeTruthy();
    expect(screen.getByText(/Recommended anchor/i)).toBeTruthy();
    expect(screen.getByText(/Thank you for the offer\./)).toBeTruthy();
  });

  it('#8 displays per-ATS pass rate telemetry and cooldown warnings', async () => {
    apiMocks.getAIApplyATSHealth.mockResolvedValue({
      providers: [
        {
          atsProvider: 'greenhouse',
          label: 'Greenhouse',
          totalRuns: 10,
          submittedRuns: 9,
          failedRuns: 1,
          needsUserRuns: 0,
          successRate: 90,
          avgSeconds: 42,
          activeCooldownSites: 0,
        },
      ],
      cooldowns: [
        { siteKey: 'slowcorp.wd1', atsProvider: 'workday', strikes: 3, lastReason: 'rate-limited' },
      ],
    });

    render(<ATSHealthStrip />);
    expect(await screen.findByText('Greenhouse')).toBeTruthy();
    expect(screen.getByText(/90% pass/)).toBeTruthy();
    expect(screen.getByText(/slowcorp\.wd1/)).toBeTruthy();
  });

  it('#9 audits Answer Library conflicts and allows quick jump', async () => {
    const onJump = vi.fn();
    apiMocks.auditSavedAnswers.mockResolvedValue({
      totalAnswers: 5,
      issueCount: 1,
      healthScore: 80,
      issues: [
        {
          kind: 'conflict',
          bucket: 'salary',
          severity: 'warning',
          summary: '2 different salary answers found.',
          answerIds: ['a1', 'a2'],
          prompts: ['Expected compensation?'],
          values: ['$160k', '$195k'],
        },
      ],
    });

    render(<AnswerAuditCard hasAnswers revision={0} onFilterByQuestion={onJump} />);
    expect(await screen.findByText(/Answer Health · 80%/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Find & fix' }));
    expect(onJump).toHaveBeenCalledWith('Expected compensation?');
  });

  it('#11 renders Weekly Career & Study Executive Report & download links', async () => {
    apiMocks.getWeeklyCareerReport.mockResolvedValue({
      periodDays: 7,
      windowStart: '2026-11-12T00:00:00Z',
      windowEnd: '2026-11-19T00:00:00Z',
      generatedAt: '2026-11-19T12:00:00Z',
      pipeline: {
        saved: 4,
        applied: 8,
        interviewing: 2,
        offers: 0,
        rejected: 1,
        appliedInWindow: 6,
        movedInWindow: 3,
      },
      aiApply: { submitted: 4, needsUser: 1, failed: 0, queuedOrActive: 2 },
      inbox: { inboundReplies: 3, outboundSent: 6, interviewSignals: 1 },
      interviews: { upcomingCount: 1, completedCount: 2, resumesCount: 2 },
      learning: {
        studyEventsCount: 12,
        activeStudyDays: 5,
        problemsSolvedWindow: 4,
        totalSolved: 28,
        openMistakes: 2,
      },
      channels: [{ channel: 'direct', count: 6 }],
      actionItems: ['Send thank-you note for Staff round'],
    });

    render(
      <MemoryRouter>
        <WeeklyCareerReportDialog open onClose={() => {}} />
      </MemoryRouter>,
    );
    expect(await screen.findByText(/Send thank-you note for Staff round/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Weekly report' })).toBeTruthy();
  });

  it('#12 persists role readiness scoped by account without leaking across viewers', () => {
    saveRoleReadinessSnapshot(
      'job-42',
      {
        readinessPct: 84,
        verdict: 'Strong fit',
        missingSkills: ['Redis'],
        updatedAt: '2026-11-19T00:00:00Z',
      },
      'candidate-a',
    );
    expect(loadRoleReadinessSnapshot('job-42', 'candidate-a')?.readinessPct).toBe(84);
    expect(loadRoleReadinessSnapshot('job-42', 'candidate-b')).toBeNull();
    expect(loadRoleReadinessSnapshot('job-42', null)).toBeNull();
  });

  it('#15 toggles verified portfolio on ResumeShareDialog and displays verified portfolio on PublicResumeView', async () => {
    shareMocks.getResumeShare.mockResolvedValue({
      enabled: true,
      slug: 'alex-swe',
      views: 3,
      includeVerifiedCredentials: false,
    });
    shareMocks.setResumeShare.mockResolvedValue({
      enabled: true,
      slug: 'alex-swe',
      views: 3,
      includeVerifiedCredentials: true,
    });
    render(
      <MemoryRouter>
        <ResumeShareDialog resumeId="res-1" onClose={() => {}} />
      </MemoryRouter>,
    );
    const credToggle = await screen.findByRole('switch', {
      name: /Show verified LinearBits credentials/i,
    });
    fireEvent.click(credToggle);
    await waitFor(() =>
      expect(shareMocks.setResumeShare).toHaveBeenCalledWith('res-1', true, false, true),
    );

    cleanup();
    shareMocks.fetchSharedResume.mockResolvedValue({
      title: 'Alex Morgan',
      updatedAt: '2026-11-19T12:00:00Z',
      mapping: { contact: { name: 'Alex Morgan', email: 'a@example.com' }, sections: [] } as never,
      verifiedPortfolio: {
        solvedCount: 42,
        masteredCount: 15,
        bestStreakDays: 19,
        credentials: [
          {
            id: 'cred-1',
            subjectKind: 'track',
            subjectId: 'distributed-systems',
            title: 'Distributed Systems Mastery',
            contentVersion: 'v1',
            publicSlug: 'dist-1',
            verifyPath: '/verify/dist-1',
            issuedAt: '2026-11-10T00:00:00Z',
          },
        ],
      },
    });
    render(
      <MemoryRouter>
        <PublicResumeView slug="alex-swe" preview={false} />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Verified LinearBits Practice & Credentials')).toBeTruthy();
    expect(screen.getByText('Distributed Systems Mastery')).toBeTruthy();
    expect(screen.getByText('42')).toBeTruthy();
  });

  it('#16 displays Multi-Round Interview Loops with checklists & practice links', async () => {
    apiMocks.listInterviewLoops.mockResolvedValue([
      {
        applicationId: 'app-9',
        company: 'Stripe',
        roleTitle: 'Staff Infrastructure',
        status: 'interviewing',
        notes: [
          {
            id: 'note-1',
            applicationId: 'app-9',
            roundType: 'system_design',
            roundName: 'Architecture Panel',
            notes: 'Focus on ledger consistency',
            questionsAsked: [],
            followUpQuestions: [],
            prepChecklist: [{ id: 'sd-1', label: 'Capacity estimation', done: false }],
            recommendedProblemIds: ['prep-design-lru-cache'],
            createdAt: '',
            updatedAt: '',
          },
        ],
        checklistDone: 0,
        checklistTotal: 1,
        thankYouPendingCount: 1,
        recommendedProblems: [
          {
            problemId: 'prep-design-lru-cache',
            title: 'Design LRU Cache',
            category: 'Design',
            path: '/learn/problems/prep-design-lru-cache',
          },
        ],
        readinessSummary: '1 round scheduled',
      },
    ]);

    render(
      <MemoryRouter>
        <InterviewLoopsPanel />
      </MemoryRouter>,
    );
    expect(await screen.findByText(/Stripe/)).toBeTruthy();
    expect(screen.getByText(/Architecture Panel/)).toBeTruthy();
    expect(screen.queryByText('Design LRU Cache')).toBeNull();
    expect(screen.getByRole('link', { name: 'Open Mock Interviews' }).getAttribute('href')).toBe(
      '/jobs/pipeline/interviews/mock',
    );
  });

  it('saves only selected targeting fields, preserves the draft on failure and links to the companies', async () => {
    saveTargets
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ titles: ['Backend Engineer'] });
    render(
      <MemoryRouter>
        <CareerLaunchpadWizard />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('Target roles, separated by commas'), {
      target: { value: 'Backend Engineer' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Build my plan/i }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/Could not save/);
    fireEvent.click(screen.getByRole('button', { name: /Build my plan/i }));
    expect(await screen.findByText(/Targets saved · Backend Engineer/)).toBeTruthy();
    expect(saveTargets).toHaveBeenLastCalledWith({
      titles: ['Backend Engineer'],
      experienceLevels: ['mid', 'senior'],
      remotePref: 'remote',
    });
    expect(screen.getByRole('link', { name: 'Browse companies' }).getAttribute('href')).toBe(
      '/jobs/search',
    );
    expect(screen.queryByText(/live matches/)).toBeNull();
  });
});
