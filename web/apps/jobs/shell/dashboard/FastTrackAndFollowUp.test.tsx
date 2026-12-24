/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  getDailyBattlePlan: vi.fn(),
  fetchRoleFastTrackPlaybook: vi.fn(),
  listFollowUpQueue: vi.fn(),
  actOnFollowUp: vi.fn(),
  getPipelineVelocity: vi.fn(),
}));

vi.mock('@jobs/shell/jobs/data/featuresApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/featuresApi')>()),
  getDailyBattlePlan: api.getDailyBattlePlan,
  fetchRoleFastTrackPlaybook: api.fetchRoleFastTrackPlaybook,
  listFollowUpQueue: api.listFollowUpQueue,
  actOnFollowUp: api.actOnFollowUp,
  getPipelineVelocity: api.getPipelineVelocity,
}));

vi.mock('@linearbits/shared/ui/toast', () => ({
  useToast: () => ({ push: vi.fn() }),
}));

import { HomeBattlePlanCard } from '@jobs/shell/dashboard/HomeBattlePlanCard';
import { RoleFastTrackPlaybookPanel } from '@jobs/shell/hub/shared/RoleFastTrackPlaybookPanel';
import { FollowUpQueueDialog } from '@jobs/shell/pipeline/applications/FollowUpQueueDialog';
import { PipelineVelocityDialog } from '@jobs/shell/pipeline/applications/PipelineVelocityDialog';

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(cleanup);

describe('Fast-Track Battle Plan, Playbook, Follow-Ups & Funnel Diagnostics', () => {
  it('renders HomeBattlePlanCard sprint tasks, weekly goal, and fast-hire playbooks', async () => {
    api.getDailyBattlePlan.mockResolvedValue({
      generatedAt: '2026-12-13T12:00:00Z',
      weeklyGoal: 12,
      appliedThisWeek: 6,
      appliedToday: 2,
      followUpsDueCount: 3,
      needsContactCount: 4,
      staleSavedCount: 2,
      activeTracks: ['full_time', 'contract'],
      sprintTasks: [
        {
          id: 'fu',
          title: 'Clear 3 overdue follow-ups',
          detail: 'Reply to active recruiter threads first.',
          priority: 1,
          actionLabel: 'Open Follow-ups',
          actionPath: '/jobs/pipeline?followups=1',
          category: 'follow_up',
        },
        {
          id: 'contacts',
          title: 'Find a contact for 4 applied roles',
          detail: 'A note to a person gets more replies.',
          priority: 2,
          actionLabel: 'Open Pipeline',
          actionPath: '/jobs/pipeline?stage=applied',
          category: 'outreach',
        },
      ],
      playbooks: [
        {
          id: 'contract-fast-lane',
          title: 'Contract & Staffing Fast-Lane',
          tag: 'Fastest',
          whyItWorks: 'Target W2/C2C roles with immediate start.',
          steps: ['Filter contract roles <3d', 'DM staffing recruiter'],
          actionLabel: 'Browse Contract',
          actionPath: '/jobs/search?employmentType=contract',
          jobTypes: ['contract'],
        },
        {
          id: 'hiring-manager',
          title: 'Bypass the ATS',
          tag: 'Bypass ATS',
          whyItWorks: 'Message the hiring manager directly.',
          steps: ['Find the manager'],
          actionLabel: 'Search LinkedIn',
          externalUrl: 'https://www.linkedin.com/search/results/people/',
        },
      ],
    });

    render(
      <MemoryRouter>
        <HomeBattlePlanCard signedIn />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Next steps')).toBeTruthy();
    expect(screen.getByText('6/12 this week (50%)')).toBeTruthy();
    expect(screen.getByText('Find a contact for 4 applied roles')).toBeTruthy();
    // Home lists the follow-ups themselves.
    expect(screen.queryByText('Clear 3 overdue follow-ups')).toBeNull();
    expect(screen.getByText(/Search strategies \(2\)/)).toBeTruthy();
    expect(screen.getByText('Target W2/C2C roles with immediate start.')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Search LinkedIn/ }).getAttribute('href')).toBe(
      'https://www.linkedin.com/search/results/people/',
    );
  });

  it('keeps the plan on screen when Home reads it again and that read fails', async () => {
    api.getDailyBattlePlan.mockResolvedValueOnce({
      weeklyGoal: 12,
      appliedThisWeek: 6,
      appliedToday: 2,
    });
    const card = (version: number) => (
      <MemoryRouter>
        <HomeBattlePlanCard signedIn version={version} />
      </MemoryRouter>
    );
    const { rerender } = render(card(0));
    await screen.findByText('6/12 this week (50%)');

    api.getDailyBattlePlan.mockResolvedValueOnce(null);
    rerender(card(1));
    expect(screen.getByText('6/12 this week (50%)')).toBeTruthy();
    await waitFor(() => expect(api.getDailyBattlePlan).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.getByText('6/12 this week (50%)')).toBeTruthy();
  });

  it('loads RoleFastTrackPlaybookPanel people links and outreach scripts on expand', async () => {
    api.fetchRoleFastTrackPlaybook.mockResolvedValue({
      ok: true,
      data: {
        title: 'Senior Go Contractor',
        company: 'Acme',
        employmentType: 'contract',
        contractType: 'w2',
        speedScore: 92,
        speedVerdict: 'fast_lane',
        signals: ['Posted within 24 hours — prime early-applicant advantage'],
        peopleLinks: [
          {
            id: 'staffing-recruiter',
            label: 'Find Staffing / Contract Recruiter',
            description: 'Contract recruiters at Acme',
            url: 'https://www.linkedin.com/search/results/people/?keywords=Acme',
          },
        ],
        warmContacts: [],
        scripts: [
          {
            id: 'contract-fast-pitch',
            label: 'Contract Fast-Track Pitch',
            channel: 'linkedin',
            audience: 'staffing',
            subject: 'Immediate availability — Senior Go Contractor',
            body: 'Hi [Name], ready to start immediately on Go systems.',
          },
        ],
        quickWins: ['Apply within 24 hours'],
      },
    });

    render(
      <RoleFastTrackPlaybookPanel
        title="Senior Go Contractor"
        company="Acme"
        employmentType="contract"
        signedIn
        defaultOpen
      />,
    );

    expect(await screen.findByText('Find Staffing / Contract Recruiter')).toBeTruthy();
    expect(screen.getByText(/Fast lane · 92/)).toBeTruthy();
    expect(screen.getByText(/ready to start immediately on Go systems/)).toBeTruthy();
  });

  it('supports FollowUpQueueDialog filtering, snooze, and done actions', async () => {
    api.listFollowUpQueue.mockResolvedValue([
      {
        id: 'app:a1:applied_fast_checkin_3d',
        targetType: 'application',
        applicationId: 'a1',
        jobTitle: 'Go Contractor',
        company: 'FastCo',
        status: 'applied',
        cadenceKind: 'applied_fast_checkin_3d',
        priority: 1,
        daysWaiting: 4,
        reason: 'Contract role — 3-day fast check-in due',
        suggestedSubject: 'Following up on Go Contractor',
        suggestedBody: 'Hi team, checking in on Go Contractor.',
      },
      {
        id: 'contact:c1:contact_follow_up',
        targetType: 'contact',
        applicationId: '',
        contactId: 'c1',
        jobTitle: 'Jane Recruiter',
        company: 'Apex Staffing',
        status: 'reached_out',
        cadenceKind: 'contact_follow_up',
        priority: 1,
        daysWaiting: 2,
        reason: 'Recruiter follow-up due',
        suggestedSubject: 'Quick follow-up',
        suggestedBody: 'Hi Jane, checking in.',
      },
    ]);
    api.actOnFollowUp.mockResolvedValue({ ok: true, data: { ok: true } });

    render(
      <MemoryRouter>
        <FollowUpQueueDialog open onClose={vi.fn()} />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Go Contractor · FastCo')).toBeTruthy();
    expect(screen.getByText('Jane Recruiter · Apex Staffing')).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: /Contacts/ }));
    expect(screen.queryByText('Go Contractor · FastCo')).toBeNull();
    expect(screen.getByText('Jane Recruiter · Apex Staffing')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Snooze 3d' }));
    await waitFor(() =>
      expect(api.actOnFollowUp).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'snooze', contactId: 'c1', snoozeDays: 3 }),
      ),
    );
    expect(api.actOnFollowUp.mock.calls[0]![0]).not.toHaveProperty('applicationId');
  });

  it('blocks unsafe javascript: and data: linkedinUrl values in playbook and follow-up queue (F056)', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    api.fetchRoleFastTrackPlaybook.mockResolvedValue({
      ok: true,
      data: {
        title: 'Go Dev',
        company: 'Acme',
        speedScore: 80,
        speedVerdict: 'fast_lane',
        signals: [],
        peopleLinks: [],
        warmContacts: [
          {
            contactId: 'bad-1',
            fullName: 'Mallory XSS',
            role: 'Recruiter',
            linkedinUrl: 'javascript:alert(1)',
          },
          {
            contactId: 'good-1',
            fullName: 'Ada Safe',
            role: 'Manager',
            linkedinUrl: 'https://www.linkedin.com/in/ada',
          },
        ],
        scripts: [],
        quickWins: [],
      },
    });
    render(<RoleFastTrackPlaybookPanel title="Go Dev" company="Acme" signedIn defaultOpen />);
    expect(await screen.findByText('Mallory XSS')).toBeTruthy();
    expect(screen.queryByTitle('Open Mallory XSS on LinkedIn')).toBeNull();
    const safeLink = screen.getByTitle('Open Ada Safe on LinkedIn') as HTMLAnchorElement;
    expect(safeLink.getAttribute('href')).toBe('https://www.linkedin.com/in/ada');

    api.listFollowUpQueue.mockResolvedValue([
      {
        targetType: 'contact',
        contactId: 'c-bad',
        jobTitle: 'Mallory Recruiter',
        company: 'EvilCo',
        status: 'reached_out',
        cadenceKind: 'contact_follow_up',
        priority: 1,
        daysWaiting: 1,
        reason: 'Follow-up due',
        suggestedSubject: 'Hi',
        suggestedBody: 'Hello',
        linkedinUrl: 'javascript:alert(1)',
      },
    ]);
    render(
      <MemoryRouter>
        <FollowUpQueueDialog open onClose={vi.fn()} />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Mallory Recruiter · EvilCo')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Copy & LinkedIn/i })).toBeNull();
    expect(openSpy).not.toHaveBeenCalled();
    openSpy.mockRestore();
  });

  it('stops retrying a failed playbook load until the user asks', async () => {
    api.fetchRoleFastTrackPlaybook.mockResolvedValue({ ok: false, error: 'boom' });

    render(<RoleFastTrackPlaybookPanel title="Go Dev" company="Acme" signedIn defaultOpen />);

    expect(await screen.findByText('boom')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.fetchRoleFastTrackPlaybook).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(api.fetchRoleFastTrackPlaybook).toHaveBeenCalledTimes(2));
  });

  it('renders PipelineVelocityDialog job-type conversion, lead-source conversion, and diagnostics', async () => {
    api.getPipelineVelocity.mockResolvedValue({
      windowDays: 60,
      totalApplications: 10,
      submittedCount: 8,
      interviewedCount: 3,
      offerCount: 1,
      acceptedCount: 0,
      overallReplyRate: 37.5,
      stageDwell: [],
      transitions: [],
      channelConversion: [],
      matchBandBreakdown: [],
      fastestEmployers: [],
      jobTypeConversion: [
        {
          employmentType: 'contract',
          label: 'Contract',
          submitted: 4,
          responded: 3,
          interviews: 2,
          offers: 1,
          responseRate: 75,
          interviewRate: 50,
          medianDaysToReply: 2.5,
        },
      ],
      leadSourceConversion: [
        {
          leadSource: 'referral',
          label: 'Warm referral',
          submitted: 3,
          responded: 2,
          interviews: 2,
          offers: 1,
          responseRate: 67,
          interviewRate: 67,
        },
      ],
      diagnosticTips: [
        {
          id: 'fastest-job-type',
          severity: 'good',
          title: 'Contract roles are converting best (75% reply rate)',
          detail: 'Lean into contract searches while keeping other tracks running.',
          actionLabel: 'Search Contract',
          actionPath: '/jobs/search?employmentType=contract',
        },
      ],
    });

    render(
      <MemoryRouter>
        <PipelineVelocityDialog open onClose={vi.fn()} />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Conversion by job type')).toBeTruthy();
    expect(screen.getByText('Conversion by lead source')).toBeTruthy();
    expect(screen.getByText('How to get hired faster — funnel diagnostics')).toBeTruthy();
    expect(screen.getByText('Contract roles are converting best (75% reply rate)')).toBeTruthy();
  });
});
