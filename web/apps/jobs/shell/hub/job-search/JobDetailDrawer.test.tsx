/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import * as features from '@/platform/config/useSiteConfigFeatures';
import { setJobsAccountScope } from '@jobs/store/jobsAccountScope';
import type { Application, JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import type { Answer, CoverLetter } from '../auto-apply/autoApplyApi';

const mockFetchJob = vi.fn();
const mockGetApplicantProfile = vi.fn();
const mockListAnswers = vi.fn();
const mockListCoverLetters = vi.fn();
const mockBuildApplicationKit = vi.fn();
const mockSubmitApplication = vi.fn();
const mockApplyToPlatformJob = vi.fn();
const mockGetCredits = vi.fn();
const mockCustomizeResume = vi.fn();

vi.mock('@jobs/shell/jobs/data/jobsApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/shell/jobs/data/jobsApi')>();
  return {
    ...actual,
    fetchJob: (...args: unknown[]) => mockFetchJob(...args),
    applyToPlatformJob: (...args: unknown[]) => mockApplyToPlatformJob(...args),
  };
});

vi.mock('../auto-apply/autoApplyApi', () => ({
  getApplicantProfile: (...args: unknown[]) => mockGetApplicantProfile(...args),
  listAnswers: (...args: unknown[]) => mockListAnswers(...args),
  listCoverLetters: (...args: unknown[]) => mockListCoverLetters(...args),
  buildApplicationKit: (...args: unknown[]) => mockBuildApplicationKit(...args),
  submitApplication: (...args: unknown[]) => mockSubmitApplication(...args),
  getCredits: (...args: unknown[]) => mockGetCredits(...args),
}));

const mockApplyByEmail = vi.hoisted(() => vi.fn());
vi.mock('./detail/emailApply', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./detail/emailApply')>()),
  applyByEmail: (...args: unknown[]) => mockApplyByEmail(...args),
}));

vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));
const noteAccount = vi.hoisted(() => ({ userId: 'note-owner', plan: 'pro', signedOut: false }));
const mockOpenAuthDialog = vi.hoisted(() => vi.fn());
vi.mock('@/platform/session/authDialogStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/session/authDialogStore')>()),
  openAuthDialog: mockOpenAuthDialog,
}));
const mockCanFeature = vi.hoisted(() =>
  vi.fn((feature: string) => feature !== 'auto_apply' || noteAccount.plan === 'pro'),
);
const mockStartUpgrade = vi.hoisted(() => vi.fn());
vi.mock('@/platform/session/authContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/session/authContext')>()),
  useAuth: () => ({ impersonating: false, userId: noteAccount.userId }),
  useAuthOptional: () => ({
    configured: true,
    loading: false,
    impersonating: false,
    userId: noteAccount.userId,
    isAnonymous: noteAccount.signedOut,
    profile: { id: noteAccount.userId, plan: noteAccount.plan },
  }),
}));
vi.mock('@/hooks/useEntitlements', () => ({
  useEntitlements: () => ({ can: mockCanFeature }),
}));
vi.mock('@jobs/hooks/useUpgradeCheckout', () => ({
  useUpgradeCheckout: () => ({ startUpgrade: mockStartUpgrade, available: true }),
}));
vi.mock('@/platform/api/contentApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/api/contentApi')>()),
  pullTechSkills: vi.fn().mockResolvedValue({ ok: false, status: 503, error: 'off' }),
}));

vi.mock('@jobs/shell/resumes/data/resumesApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/shell/resumes/data/resumesApi')>();
  return {
    ...actual,
    customizeResume: (...args: unknown[]) => mockCustomizeResume(...args),
  };
});

import { JobDetailDrawer } from './JobDetailDrawer';
import { notifyCreditsChanged } from '../shared/creditsSignal';

function job(id: string, title: string): JobSummary {
  return {
    id,
    companyId: `c-${id}`,
    companyName: 'Acme',
    companySlug: 'acme',
    source: 'greenhouse',
    title,
    location: 'Berlin',
    remote: true,
    department: 'Engineering',
    applyUrl: `https://example.com/${id}`,
    status: 'active',
    ghostScore: 12,
    firstSeenAt: '2026-07-01T00:00:00Z',
    lastSeenAt: '2026-07-08T00:00:00Z',
    lastChangedAt: '2026-07-08T00:00:00Z',
    companyLogoUrl: '',
  };
}

function application(overrides: Partial<Application> = {}): Application {
  return {
    id: 'app-1',
    jobId: 'j1',
    status: 'saved',
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    kitReady: false,
    jobTitle: 'Backend Engineer',
    jobCompany: 'Acme',
    job: job('j1', 'Backend Engineer'),
    appliedAt: null,
    createdAt: '2026-07-08T00:00:00Z',
    updatedAt: '2026-07-08T00:00:00Z',
    ...overrides,
  };
}

const coverLetter: CoverLetter = {
  id: 'cl-1',
  title: 'Generic cover letter',
  body: 'Dear hiring team, ...',
  tone: 'professional',
  source: 'manual',
  jobId: null,
  jobTitle: '',
  jobCompany: '',
  createdAt: '2026-07-01T00:00:00Z',
  updatedAt: '2026-07-01T00:00:00Z',
};

const answer: Answer = {
  id: 'ans-1',
  category: 'general',
  question: 'Why us?',
  answer: 'Because of the mission.',
  isDefault: false,
  createdAt: '2026-07-01T00:00:00Z',
  updatedAt: '2026-07-01T00:00:00Z',
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-07-20T12:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('JobDetailDrawer kit builder picker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchJob.mockResolvedValue({
      ok: true,
      job: {
        ...job('j1', 'Backend Engineer'),
        description: 'Build reliable products.',
        contentHash: 'hash',
        events: [],
      },
    });
    mockGetApplicantProfile.mockResolvedValue(null);
    mockListAnswers.mockResolvedValue([answer]);
    mockListCoverLetters.mockResolvedValue([coverLetter]);
    mockGetCredits.mockResolvedValue({ balance: 5 });
  });

  function renderSavedApplication(onApplicationUpdated = vi.fn()) {
    return render(
      <JobDetailDrawer
        jobId="j1"
        summary={job('j1', 'Backend Engineer')}
        match={null}
        application={application({ kitReady: true })}
        activeResumeId={null}
        canWrite
        onClose={vi.fn()}
        onSave={vi.fn()}
        onMove={vi.fn()}
        onLinkVariant={vi.fn()}
        onOpenResumes={vi.fn()}
        onPrepareInterview={vi.fn()}
        onApplicationUpdated={onApplicationUpdated}
      />,
    );
  }

  it('asks before emailing the application and keeps a pending send off the row (W2/W9)', async () => {
    window.localStorage.setItem('jobs.mail.undoSeconds', '0');
    mockFetchJob.mockResolvedValue({
      ok: true,
      job: {
        ...job('j1', 'Backend Engineer'),
        applyEmail: 'jobs@acme.test',
        description: 'Build reliable products.',
        contentHash: 'hash',
        events: [],
      },
    });
    mockApplyByEmail.mockResolvedValue({ status: 'pending', message: '', creditsBalance: 4 });
    const onUpdated = vi.fn();
    try {
      renderSavedApplication(onUpdated);
      fireEvent.click(await screen.findByRole('button', { name: 'Apply by email' }));
      const confirm = await screen.findByRole('dialog', {
        name: 'Send your application by email?',
      });
      expect(confirm.textContent).toContain('jobs@acme.test');
      expect(confirm.textContent).toContain('Application: Backend Engineer — Applicant');
      expect(mockApplyByEmail).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Send application' }));
      expect(await screen.findByText(/Your application email is on its way/)).toBeTruthy();
      expect(mockApplyByEmail).toHaveBeenCalledWith('app-1');
      expect(onUpdated).not.toHaveBeenCalled();
    } finally {
      window.localStorage.removeItem('jobs.mail.undoSeconds');
    }
  });

  it('leaves manual and assisted options available when AI Apply is disabled', async () => {
    const flag = vi
      .spyOn(features, 'useFeatureFlag')
      .mockImplementation((name) => name !== 'jobs_ai_apply');
    try {
      renderSavedApplication();
      expect(await screen.findByRole('button', { name: 'Apply manually' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Apply (assisted)' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: /^AI Apply/ })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Best résumé' })).toBeNull();
    } finally {
      flag.mockRestore();
    }
  });

  it('keeps assisted apply available when every credit is reserved', async () => {
    mockGetCredits.mockResolvedValue({ balance: 5, availableBalance: 0 });
    renderSavedApplication();
    expect(await screen.findByText(/held by open AI Apply runs/)).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Apply (assisted)' }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    mockGetCredits.mockResolvedValue({ balance: 5, availableBalance: 1 });
    act(() => notifyCreditsChanged());
    await waitFor(() => expect(mockGetCredits).toHaveBeenLastCalledWith('app-1'));
    expect(button.disabled).toBe(false);
  });

  it('does not record an assisted apply when the employer tab is blocked', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    try {
      const onUpdated = vi.fn();
      renderSavedApplication(onUpdated);
      fireEvent.click(await screen.findByRole('button', { name: 'Apply (assisted)' }));
      expect(await screen.findByText(/Allow pop-ups for Jobs/)).toBeTruthy();
      expect(mockSubmitApplication).not.toHaveBeenCalled();
      expect(onUpdated).not.toHaveBeenCalled();
    } finally {
      open.mockRestore();
    }
  });

  it('opens the employer tab and records assisted apply without credits', async () => {
    const tab = { closed: false, opener: window, location: { replace: vi.fn() }, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    try {
      const applied = application({ kitReady: true, status: 'applied' });
      mockGetCredits.mockResolvedValue({ balance: 0, availableBalance: 0 });
      mockSubmitApplication.mockResolvedValue({
        application: applied,
        applyUrl: 'https://example.com/j1',
        creditsBalance: 0,
      });
      const onUpdated = vi.fn();
      renderSavedApplication(onUpdated);
      fireEvent.click(await screen.findByRole('button', { name: 'Apply (assisted)' }));
      expect(await screen.findByText(/Assisted apply recorded/)).toBeTruthy();
      expect(open).toHaveBeenCalledWith('about:blank', '_blank');
      expect(tab.opener).toBeNull();
      expect(open.mock.invocationCallOrder[0]).toBeLessThan(
        mockSubmitApplication.mock.invocationCallOrder[0]!,
      );
      expect(tab.location.replace).toHaveBeenCalledWith('https://example.com/j1');
      expect(onUpdated).toHaveBeenCalledWith(applied);
    } finally {
      open.mockRestore();
    }
  });

  it('blocks employer and assisted actions for an old active posting', async () => {
    const oldJob = {
      ...job('j1', 'Backend Engineer'),
      postedAt: '2026-06-01T00:00:00Z',
      lastSeenAt: '2026-06-02T00:00:00Z',
    };
    mockFetchJob.mockResolvedValue({
      ok: true,
      job: { ...oldJob, description: 'Build reliable products.', contentHash: 'hash', events: [] },
    });
    render(
      <JobDetailDrawer
        jobId="j1"
        summary={oldJob}
        match={null}
        application={application({ kitReady: true })}
        activeResumeId={null}
        canWrite
        onClose={vi.fn()}
        onSave={vi.fn()}
        onMove={vi.fn()}
        onLinkVariant={vi.fn()}
        onPrepareInterview={vi.fn()}
        onOpenResumes={vi.fn()}
        onApplicationUpdated={vi.fn()}
      />,
    );
    expect(await screen.findByText('Old · 30–59 days')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Apply' })).toBeNull();
    for (const button of screen.queryAllByRole('button', {
      name: /Apply \(assisted\)|Apply manually/,
    })) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it.each(['interviewing', 'offer', 'accepted', 'rejected', 'withdrawn', 'no_response'] as const)(
    'does not start another application from %s',
    async (status) => {
      render(
        <JobDetailDrawer
          jobId="j1"
          summary={job('j1', 'Backend Engineer')}
          match={null}
          application={application({ status, kitReady: true })}
          activeResumeId={null}
          canWrite
          onClose={vi.fn()}
          onSave={vi.fn()}
          onMove={vi.fn()}
          onLinkVariant={vi.fn()}
          onPrepareInterview={vi.fn()}
          onOpenResumes={vi.fn()}
          onApplicationUpdated={vi.fn()}
        />,
      );
      expect(await screen.findByRole('link', { name: 'View posting' })).toBeTruthy();
      const manual = await screen.findByRole('button', { name: 'Apply manually' });
      expect((manual as HTMLButtonElement).disabled).toBe(true);
      for (const button of screen.queryAllByRole('button', { name: /Apply \(assisted\)/ }))
        expect((button as HTMLButtonElement).disabled).toBe(true);
    },
  );

  it('offers a cover-letter select and answer checkboxes, and includes the selection when building a kit', async () => {
    const app = application();
    mockBuildApplicationKit.mockResolvedValue({
      application: {
        ...app,
        kitReady: true,
        coverLetterId: coverLetter.id,
      },
      readiness: {
        ready: 5,
        total: 5,
        percent: 100,
        items: [
          { key: 'identity', label: 'Contact & identity', status: 'ready' },
          { key: 'resume', label: 'Résumé', status: 'ready' },
          { key: 'coverLetter', label: 'Cover letter', status: 'ready' },
          { key: 'answers', label: 'Screening answers', status: 'ready' },
          { key: 'workAuth', label: 'Work authorization', status: 'ready' },
        ],
      },
    });

    render(
      <JobDetailDrawer
        jobId="j1"
        summary={job('j1', 'Backend Engineer')}
        match={null}
        application={app}
        activeResumeId={null}
        canWrite={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onMove={vi.fn()}
        onLinkVariant={vi.fn()}
        onPrepareInterview={vi.fn()}
        onOpenResumes={vi.fn()}
        onApplicationUpdated={vi.fn()}
      />,
    );

    await screen.findByText('Build an application kit');
    const coverLetterSelect = await screen.findByLabelText('Cover letter');
    fireEvent.change(coverLetterSelect, { target: { value: coverLetter.id } });

    const answerCheckbox = screen.getByText('Why us?').previousElementSibling as HTMLInputElement;
    fireEvent.click(answerCheckbox);

    fireEvent.click(screen.getByRole('button', { name: /Build kit/ }));

    await waitFor(() =>
      expect(mockBuildApplicationKit).toHaveBeenCalledWith('app-1', {
        coverLetterId: coverLetter.id,
        answerIds: [answer.id],
      }),
    );
    expect(await screen.findByText(/Application kit is complete/)).toBeTruthy();
    expect(screen.getByLabelText('Application kit readiness')).toBeTruthy();
  });

  it('pre-picks the cover letter written for this posting', async () => {
    const forJob: CoverLetter = { ...coverLetter, id: 'cl-job', title: 'For j1', jobId: 'j1' };
    mockListCoverLetters.mockResolvedValue([coverLetter, forJob]);
    render(
      <JobDetailDrawer
        jobId="j1"
        summary={job('j1', 'Backend Engineer')}
        match={null}
        application={application()}
        activeResumeId={null}
        canWrite={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onMove={vi.fn()}
        onLinkVariant={vi.fn()}
        onPrepareInterview={vi.fn()}
        onOpenResumes={vi.fn()}
        onApplicationUpdated={vi.fn()}
      />,
    );
    const select = (await screen.findByLabelText('Cover letter')) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe('cl-job'));
  });

  it('keeps a kit build that finishes after stepping to another role off that role', async () => {
    mockFetchJob
      .mockResolvedValueOnce({
        ok: true,
        job: {
          ...job('j1', 'Backend Engineer'),
          description: 'One.',
          contentHash: 'h1',
          events: [],
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        job: {
          ...job('j2', 'Platform Engineer'),
          description: 'Two.',
          contentHash: 'h2',
          events: [],
        },
      });
    let finish: (value: unknown) => void = () => undefined;
    mockBuildApplicationKit.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const props = {
      match: null,
      activeResumeId: null,
      canWrite: true,
      onClose: vi.fn(),
      onSave: vi.fn(),
      onMove: vi.fn(),
      onLinkVariant: vi.fn(),
      onPrepareInterview: vi.fn(),
      onOpenResumes: vi.fn(),
      onApplicationUpdated: vi.fn(),
    };
    const { rerender } = render(
      <MemoryRouter>
        <JobDetailDrawer
          {...props}
          jobId="j1"
          summary={job('j1', 'Backend Engineer')}
          application={application({ jobId: 'j1' })}
        />
      </MemoryRouter>,
    );
    await screen.findByText('Build an application kit');
    fireEvent.click(screen.getByRole('button', { name: /Build kit/ }));
    await waitFor(() => expect(mockBuildApplicationKit).toHaveBeenCalledTimes(1));

    rerender(
      <MemoryRouter>
        <JobDetailDrawer
          {...props}
          jobId="j2"
          summary={job('j2', 'Platform Engineer')}
          application={application({
            id: 'app-2',
            jobId: 'j2',
            job: job('j2', 'Platform Engineer'),
          })}
        />
      </MemoryRouter>,
    );
    await screen.findByText('Build an application kit');
    finish({
      application: { ...application({ jobId: 'j1' }), kitReady: true },
      readiness: {
        ready: 2,
        total: 5,
        percent: 40,
        items: [{ key: 'resume', label: 'Résumé', status: 'missing' }],
      },
    });
    await waitFor(() => expect(props.onApplicationUpdated).toHaveBeenCalledTimes(1));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByText('Build an application kit')).toBeTruthy();
    expect(screen.queryByText(/Still missing/)).toBeNull();
    expect(screen.queryByLabelText('Application kit readiness')).toBeNull();
  });

  it('clears kit picker selections when switching to another job', async () => {
    const secondCoverLetter: CoverLetter = { ...coverLetter, id: 'cl-2', title: 'Tailored letter' };
    const secondAnswer: Answer = { ...answer, id: 'ans-2', question: 'Tell us about yourself' };
    mockListCoverLetters.mockResolvedValue([coverLetter, secondCoverLetter]);
    mockListAnswers.mockResolvedValue([answer, secondAnswer]);
    mockFetchJob
      .mockResolvedValueOnce({
        ok: true,
        job: {
          ...job('j1', 'Backend Engineer'),
          description: 'Build reliable products.',
          contentHash: 'hash',
          events: [],
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        job: {
          ...job('j2', 'Platform Engineer'),
          description: 'Scale the platform.',
          contentHash: 'hash-2',
          events: [],
        },
      });
    mockBuildApplicationKit.mockResolvedValue({
      application: { ...application({ jobId: 'j1' }), kitReady: true },
      readiness: {
        ready: 2,
        total: 5,
        percent: 40,
        items: [],
      },
    });

    const { rerender } = render(
      <JobDetailDrawer
        jobId="j1"
        summary={job('j1', 'Backend Engineer')}
        match={null}
        application={application({ jobId: 'j1' })}
        activeResumeId={null}
        canWrite={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onMove={vi.fn()}
        onLinkVariant={vi.fn()}
        onPrepareInterview={vi.fn()}
        onOpenResumes={vi.fn()}
        onApplicationUpdated={vi.fn()}
      />,
    );

    await screen.findByText('Build an application kit');
    fireEvent.change(await screen.findByLabelText('Cover letter'), {
      target: { value: coverLetter.id },
    });
    fireEvent.click(screen.getByText('Why us?').previousElementSibling as HTMLInputElement);

    rerender(
      <JobDetailDrawer
        jobId="j2"
        summary={job('j2', 'Platform Engineer')}
        match={null}
        application={application({ id: 'app-2', jobId: 'j2', job: job('j2', 'Platform Engineer') })}
        activeResumeId={null}
        canWrite={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onMove={vi.fn()}
        onLinkVariant={vi.fn()}
        onPrepareInterview={vi.fn()}
        onOpenResumes={vi.fn()}
        onApplicationUpdated={vi.fn()}
      />,
    );

    await screen.findByText('Build an application kit');
    expect((screen.getByLabelText('Cover letter') as HTMLSelectElement).value).toBe('');
    expect((screen.getByText('Why us?').previousElementSibling as HTMLInputElement).checked).toBe(
      false,
    );
    expect(
      (screen.getByText('Tell us about yourself').previousElementSibling as HTMLInputElement)
        .checked,
    ).toBe(false);
  });

  it('builds a kit with no selection when nothing is picked', async () => {
    const app = application();
    mockBuildApplicationKit.mockResolvedValue({
      application: { ...app, kitReady: true },
      readiness: {
        ready: 2,
        total: 5,
        percent: 40,
        items: [
          { key: 'identity', label: 'Contact & identity', status: 'missing' },
          { key: 'resume', label: 'Résumé', status: 'ready' },
          { key: 'coverLetter', label: 'Cover letter', status: 'missing' },
          { key: 'answers', label: 'Screening answers', status: 'missing' },
          { key: 'workAuth', label: 'Work authorization', status: 'ready' },
        ],
      },
    });

    render(
      <MemoryRouter>
        <JobDetailDrawer
          jobId="j1"
          summary={job('j1', 'Backend Engineer')}
          match={null}
          application={app}
          activeResumeId={null}
          canWrite={true}
          onClose={vi.fn()}
          onSave={vi.fn()}
          onMove={vi.fn()}
          onLinkVariant={vi.fn()}
          onPrepareInterview={vi.fn()}
          onOpenResumes={vi.fn()}
          onApplicationUpdated={vi.fn()}
        />
      </MemoryRouter>,
    );

    await screen.findByText('Build an application kit');
    fireEvent.click(screen.getByRole('button', { name: /Build kit/ }));

    await waitFor(() => expect(mockBuildApplicationKit).toHaveBeenCalledWith('app-1', {}));
    // An unfinished kit is a to-do with a way to fix it, not an error.
    expect(
      await screen.findByText(/Still missing: Contact & identity, Cover letter, Screening answers/),
    ).toBeTruthy();
    expect(screen.getByText('Finish your application kit')).toBeTruthy();
    expect(screen.queryByText('Something went wrong')).toBeNull();
    expect(screen.getByRole('link', { name: 'Open Writing Kit' })).toBeTruthy();
    expect(screen.getByText('Application kit · 2 of 5 ready')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Apply (assisted)' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('submits an internal job only after required answers and explicit consent', async () => {
    const internalJob: JobSummary = {
      ...job('j1', 'Backend Engineer'),
      applicationChannel: 'internal',
    };
    mockFetchJob.mockResolvedValueOnce({
      ok: true,
      job: {
        ...internalJob,
        description: 'Build reliable products.',
        contentHash: 'hash',
        screeningQuestions: [
          {
            id: 'work-auth',
            question: 'Are you authorized to work in the United States?',
            type: 'boolean',
            required: true,
          },
          {
            id: 'locations',
            question: 'Where can you work?',
            type: 'multiselect',
            required: true,
            options: ['Chicago', 'Remote'],
          },
        ],
        events: [],
      },
    });
    mockApplyToPlatformJob.mockResolvedValue({
      ok: true,
      data: {
        created: true,
        submission: {
          id: 'submission-1',
          submittedAt: '2026-07-28T12:00:00Z',
          updatedAt: '2026-07-28T12:00:00Z',
        },
      },
    });
    const onApplicationUpdated = vi.fn();

    render(
      <JobDetailDrawer
        jobId="j1"
        summary={internalJob}
        match={null}
        application={application()}
        activeResumeId="resume-1"
        canWrite={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onMove={vi.fn()}
        onLinkVariant={vi.fn()}
        onPrepareInterview={vi.fn()}
        onOpenResumes={vi.fn()}
        onApplicationUpdated={onApplicationUpdated}
      />,
    );

    await screen.findByText('Review and submit your application');
    expect(screen.queryByRole('button', { name: 'Apply (assisted)' })).toBeNull();
    const submit = screen.getByRole('button', { name: 'Submit application' });
    expect((submit as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('Are you authorized to work in the United States?'), {
      target: { value: 'true' },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Remote' }));
    fireEvent.change(screen.getByLabelText('Cover letter'), {
      target: { value: coverLetter.id },
    });
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: /I consent to share this submitted résumé/,
      }),
    );
    expect((submit as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(submit);

    await waitFor(() =>
      expect(mockApplyToPlatformJob).toHaveBeenCalledWith(
        'j1',
        {
          resumeId: 'resume-1',
          coverLetter: coverLetter.body,
          answers: { 'work-auth': true, locations: ['Remote'] },
          consent: true,
          consentVersion: 'first-party-v1',
        },
        'first-party:app-1',
      ),
    );
    expect(onApplicationUpdated).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'app-1',
        status: 'applied',
        applyMethod: 'internal',
        appliedAt: '2026-07-28T12:00:00Z',
      }),
    );
    expect(await screen.findByText(/Application submitted directly to Acme/)).toBeTruthy();
  });

  it('asks a signed-out visitor to sign in to apply to a shared role', async () => {
    noteAccount.signedOut = true;
    try {
      const internalJob: JobSummary = {
        ...job('j1', 'Backend Engineer'),
        applyUrl: '',
        applicationChannel: 'internal',
      };
      mockFetchJob.mockResolvedValueOnce({
        ok: true,
        job: { ...internalJob, description: 'Build.', contentHash: 'hash', events: [] },
      });
      render(
        <JobDetailDrawer
          jobId="j1"
          summary={internalJob}
          match={null}
          application={null}
          activeResumeId={null}
          canWrite={false}
          onClose={vi.fn()}
          onSave={vi.fn()}
          onMove={vi.fn()}
          onLinkVariant={vi.fn()}
          onPrepareInterview={vi.fn()}
          onOpenResumes={vi.fn()}
        />,
      );
      fireEvent.click(await screen.findByRole('button', { name: 'Sign in to apply' }));
      expect(mockOpenAuthDialog).toHaveBeenCalledWith({ source: 'jobs-role-link' });
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Tailor' })).toBeNull();
    } finally {
      noteAccount.signedOut = false;
    }
  });

  it('starts an application to a shared role, and shows it as sent once applied', async () => {
    const internalJob: JobSummary = {
      ...job('j1', 'Backend Engineer'),
      applyUrl: '',
      applicationChannel: 'internal',
    };
    mockFetchJob.mockResolvedValue({
      ok: true,
      job: { ...internalJob, description: 'Build.', contentHash: 'hash', events: [] },
    });
    const onSave = vi.fn().mockResolvedValue(null);
    const drawer = (app: Application | null) => (
      <MemoryRouter>
        <JobDetailDrawer
          jobId="j1"
          summary={internalJob}
          match={null}
          application={app}
          activeResumeId="resume-1"
          canWrite={true}
          onClose={vi.fn()}
          onSave={onSave}
          onMove={vi.fn()}
          onLinkVariant={vi.fn()}
          onPrepareInterview={vi.fn()}
          onOpenResumes={vi.fn()}
        />
      </MemoryRouter>
    );
    const { rerender } = render(drawer(null));
    fireEvent.click(await screen.findByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('j1'));
    rerender(drawer(application({ status: 'interviewing' })));
    expect(await screen.findByText('You already applied for this role')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Submit application' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
  });

  it('keeps direct submission blocked until a résumé is selected', async () => {
    const internalJob: JobSummary = {
      ...job('j1', 'Backend Engineer'),
      applicationChannel: 'internal',
    };
    mockFetchJob.mockResolvedValueOnce({
      ok: true,
      job: {
        ...internalJob,
        description: 'Build reliable products.',
        contentHash: 'hash',
        screeningQuestions: [],
        events: [],
      },
    });

    render(
      <MemoryRouter>
        <JobDetailDrawer
          jobId="j1"
          summary={internalJob}
          match={null}
          application={application()}
          activeResumeId={null}
          canWrite={true}
          onClose={vi.fn()}
          onSave={vi.fn()}
          onMove={vi.fn()}
          onLinkVariant={vi.fn()}
          onPrepareInterview={vi.fn()}
          onOpenResumes={vi.fn()}
        />
      </MemoryRouter>,
    );

    await screen.findByText('Review and submit your application');
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: /I consent to share this submitted résumé/,
      }),
    );
    const submit = screen.getByRole('button', { name: 'Submit application' });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Add a résumé before you submit/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to Résumés' })).toBeTruthy();
  });

  it('labels posting confidence as the inverse of ghost risk', async () => {
    const riskyJob = { ...job('j1', 'Backend Engineer'), ghostScore: 73 };
    mockFetchJob.mockResolvedValueOnce({
      ok: true,
      job: {
        ...riskyJob,
        description: 'Build reliable products.',
        contentHash: 'hash',
        events: [],
      },
    });

    render(
      <JobDetailDrawer
        jobId="j1"
        summary={riskyJob}
        match={null}
        application={null}
        activeResumeId={null}
        canWrite={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onMove={vi.fn()}
        onLinkVariant={vi.fn()}
        onPrepareInterview={vi.fn()}
        onOpenResumes={vi.fn()}
      />,
    );

    await screen.findByText('Posting confidence');
    expect(screen.getByText('27%')).toBeTruthy();
    expect(screen.queryByText(/ghost risk/)).toBeNull();
  });

  it('renders no employer links when applyUrl is not a safe http(s) URL', async () => {
    const unsafeJob: JobSummary = {
      ...job('j1', 'Backend Engineer'),
      applyUrl: 'javascript:alert(1)',
    };
    mockFetchJob.mockResolvedValueOnce({
      ok: true,
      job: {
        ...unsafeJob,
        description: 'Build reliable products.',
        contentHash: 'hash',
        events: [],
      },
    });

    render(
      <JobDetailDrawer
        jobId="j1"
        summary={unsafeJob}
        match={null}
        application={null}
        activeResumeId={null}
        canWrite={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onMove={vi.fn()}
        onLinkVariant={vi.fn()}
        onPrepareInterview={vi.fn()}
        onOpenResumes={vi.fn()}
      />,
    );

    await screen.findByRole('dialog', { name: 'Backend Engineer' });
    expect(screen.queryByRole('link', { name: 'Apply' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Open employer URL' })).toBeNull();
  });

  it('keeps the original-posting link for a safe https applyUrl', async () => {
    render(
      <JobDetailDrawer
        jobId="j1"
        summary={job('j1', 'Backend Engineer')}
        match={null}
        application={null}
        activeResumeId={null}
        canWrite={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onMove={vi.fn()}
        onLinkVariant={vi.fn()}
        onPrepareInterview={vi.fn()}
        onOpenResumes={vi.fn()}
      />,
    );

    const link = await screen.findByRole('link', { name: 'Apply' });
    expect(link.getAttribute('href')).toBe('https://example.com/j1');
  });

  it('drafts a message for the role from the template library', async () => {
    render(
      <JobDetailDrawer
        jobId="j1"
        summary={job('j1', 'Backend Engineer')}
        match={null}
        application={null}
        activeResumeId={null}
        canWrite={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onMove={vi.fn()}
        onLinkVariant={vi.fn()}
        onPrepareInterview={vi.fn()}
        onOpenResumes={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'More actions' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Draft a message/ }));
    const composer = await screen.findByRole('dialog', { name: 'Draft a message' });
    expect(
      within(composer)
        .getByRole('button', { name: /^Fits this stage/ })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    fireEvent.click(
      within(composer).getByRole('button', { name: /^Asking a friend for a referral/ }),
    );
    await waitFor(() => expect(composer.textContent).toContain('Backend Engineer'));
    expect(within(composer).getByRole('button', { name: /^Copy/ })).toBeTruthy();

    // Escape closes only the composer; the role dialog stays open beneath it.
    fireEvent.keyDown(composer, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Draft a message' })).toBeNull(),
    );
    expect(screen.getByRole('dialog', { name: 'Backend Engineer' })).toBeTruthy();
  });

  it('names the unanswered required questions when the server rejects a submission', async () => {
    const internalJob: JobSummary = {
      ...job('j1', 'Backend Engineer'),
      applicationChannel: 'internal',
    };
    mockFetchJob.mockResolvedValueOnce({
      ok: true,
      job: {
        ...internalJob,
        description: 'Build reliable products.',
        contentHash: 'hash',
        screeningQuestions: [
          {
            id: 'work-auth',
            question: 'Are you authorized to work in the United States?',
            type: 'boolean',
            required: true,
          },
        ],
        events: [],
      },
    });
    mockApplyToPlatformJob.mockResolvedValue({
      ok: false,
      status: 400,
      error: 'required answers missing',
      missingQuestionIds: ['work-auth'],
    });

    render(
      <JobDetailDrawer
        jobId="j1"
        summary={internalJob}
        match={null}
        application={application()}
        activeResumeId="resume-1"
        canWrite={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onMove={vi.fn()}
        onLinkVariant={vi.fn()}
        onPrepareInterview={vi.fn()}
        onOpenResumes={vi.fn()}
      />,
    );

    await screen.findByText('Review and submit your application');
    fireEvent.change(screen.getByLabelText('Are you authorized to work in the United States?'), {
      target: { value: 'true' },
    });
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: /I consent to share this submitted résumé/,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Submit application' }));

    expect(
      await screen.findByText(
        'Answer the required employer question: Are you authorized to work in the United States?',
      ),
    ).toBeTruthy();
  });

  it('does not expose original or assisted apply actions for a gone job', async () => {
    const goneJob: JobSummary = { ...job('j1', 'Backend Engineer'), status: 'gone' };
    mockFetchJob.mockResolvedValueOnce({
      ok: true,
      job: {
        ...goneJob,
        description: 'Build reliable products.',
        contentHash: 'hash',
        events: [],
      },
    });

    const { container } = render(
      <JobDetailDrawer
        jobId="j1"
        summary={goneJob}
        match={null}
        application={application({ job: goneJob })}
        activeResumeId={null}
        canWrite={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onMove={vi.fn()}
        onLinkVariant={vi.fn()}
        onPrepareInterview={vi.fn()}
        onOpenResumes={vi.fn()}
      />,
    );

    await screen.findByRole('dialog', { name: 'Backend Engineer' });
    expect(screen.queryByRole('link', { name: 'Apply' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Apply (assisted)' })).toBeNull();
    // There is no footer bar at all: every action rides in the header.
    expect(container.querySelector('.jobs-job-dialog__foot')).toBeNull();
  });

  it('reports a failed variant link instead of claiming the résumé is attached', async () => {
    mockCustomizeResume.mockResolvedValue({
      ok: true,
      result: { variant: { id: 'v1' } },
    });
    const onLinkVariant = vi.fn().mockResolvedValue('Session expired — sign in again');

    render(
      <JobDetailDrawer
        jobId="j1"
        summary={job('j1', 'Backend Engineer')}
        match={null}
        application={application()}
        activeResumeId="r1"
        canWrite={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onMove={vi.fn()}
        onLinkVariant={onLinkVariant}
        onPrepareInterview={vi.fn()}
        onOpenResumes={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Tailor' }));

    expect(await screen.findByText('Session expired — sign in again')).toBeTruthy();
    expect(onLinkVariant).toHaveBeenCalledWith('app-1', 'v1');
    expect(screen.queryByText(/Tailored variant linked to your Acme application/)).toBeNull();
  });

  it('says the variant was only saved when the customize call returns no variant', async () => {
    mockCustomizeResume.mockResolvedValue({ ok: true, result: {} });
    const onLinkVariant = vi.fn();

    render(
      <JobDetailDrawer
        jobId="j1"
        summary={job('j1', 'Backend Engineer')}
        match={null}
        application={application()}
        activeResumeId="r1"
        canWrite={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onMove={vi.fn()}
        onLinkVariant={onLinkVariant}
        onPrepareInterview={vi.fn()}
        onOpenResumes={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Tailor' }));

    expect(await screen.findByText('Tailored variant saved for Acme')).toBeTruthy();
    expect(onLinkVariant).not.toHaveBeenCalled();
  });

  it('names the dialog from the job title and restores focus when closed', async () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Open job details';
    document.body.append(trigger);
    trigger.focus();
    let closeDrawer = () => {};

    try {
      const rendered = render(
        <JobDetailDrawer
          jobId="j1"
          summary={job('j1', 'Backend Engineer')}
          match={null}
          application={null}
          activeResumeId={null}
          canWrite={true}
          onClose={() => closeDrawer()}
          onSave={vi.fn()}
          onMove={vi.fn()}
          onLinkVariant={vi.fn()}
          onPrepareInterview={vi.fn()}
          onOpenResumes={vi.fn()}
        />,
      );
      closeDrawer = rendered.unmount;

      const dialog = await screen.findByRole('dialog', { name: 'Backend Engineer' });
      await waitFor(() => expect(document.activeElement).toBe(dialog));
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(document.activeElement).toBe(trigger);
    } finally {
      trigger.remove();
    }
  });

  it('refocuses the drawer when jobId changes', async () => {
    mockFetchJob.mockImplementation(async (id: string) => job(id, `${id} title`));

    const { rerender } = render(
      <JobDetailDrawer
        jobId="j1"
        summary={job('j1', 'Backend Engineer')}
        match={null}
        application={null}
        activeResumeId={null}
        canWrite={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onMove={vi.fn()}
        onLinkVariant={vi.fn()}
        onPrepareInterview={vi.fn()}
        onOpenResumes={vi.fn()}
      />,
    );

    const firstDialog = await screen.findByRole('dialog', { name: 'Backend Engineer' });
    await waitFor(() => expect(document.activeElement).toBe(firstDialog));

    rerender(
      <JobDetailDrawer
        jobId="j2"
        summary={job('j2', 'Platform Engineer')}
        match={null}
        application={null}
        activeResumeId={null}
        canWrite={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onMove={vi.fn()}
        onLinkVariant={vi.fn()}
        onPrepareInterview={vi.fn()}
        onOpenResumes={vi.fn()}
      />,
    );

    const secondDialog = await screen.findByRole('dialog', { name: 'Platform Engineer' });
    await waitFor(() => expect(document.activeElement).toBe(secondDialog));
  });
  it('shows a picked tracker status at once and sends a second pick only after the first lands', async () => {
    let finishFirst!: (error: string | null) => void;
    const onMove = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<string | null>((resolve) => {
            finishFirst = resolve;
          }),
      )
      .mockResolvedValue(null);
    render(
      <JobDetailDrawer
        jobId="j1"
        summary={job('j1', 'Backend Engineer')}
        match={null}
        application={application()}
        activeResumeId={null}
        canWrite={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onMove={onMove}
        onLinkVariant={vi.fn()}
        onPrepareInterview={vi.fn()}
        onOpenResumes={vi.fn()}
      />,
    );

    const status = (await screen.findByLabelText(/In tracker/)) as HTMLSelectElement;
    fireEvent.change(status, { target: { value: 'applied' } });
    expect(status.value).toBe('applied');
    fireEvent.change(status, { target: { value: 'interviewing' } });
    expect(status.value).toBe('interviewing');
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenLastCalledWith('app-1', 'applied');

    finishFirst(null);
    await waitFor(() => expect(onMove).toHaveBeenCalledTimes(2));
    expect(onMove).toHaveBeenLastCalledWith('app-1', 'interviewing');
  });

  it('keeps the tracker status read-only while viewing as a member', async () => {
    const onMove = vi.fn();
    render(
      <JobDetailDrawer
        jobId="j1"
        summary={job('j1', 'Backend Engineer')}
        match={null}
        application={application()}
        activeResumeId={null}
        canWrite={false}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onMove={onMove}
        onLinkVariant={vi.fn()}
        onPrepareInterview={vi.fn()}
        onOpenResumes={vi.fn()}
      />,
    );

    const status = (await screen.findByLabelText(/In tracker/)) as HTMLSelectElement;
    expect(status.disabled).toBe(true);
    fireEvent.change(status, { target: { value: 'applied' } });
    expect(onMove).not.toHaveBeenCalled();
  });
});

describe('JobDetailDrawer result browsing', () => {
  const button = (name: string | RegExp) => screen.getByRole('button', { name });

  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchJob.mockImplementation(async (id: string) => ({
      ok: true,
      job: {
        ...job(id, `${id} role`),
        salaryMin: 120_000,
        salaryMax: 150_000,
        salaryCurrency: 'USD',
        description: 'Build reliable products.',
        contentHash: 'hash',
        events: [],
      },
    }));
    mockGetApplicantProfile.mockResolvedValue(null);
    mockListAnswers.mockResolvedValue([]);
    mockListCoverLetters.mockResolvedValue([]);
    mockGetCredits.mockResolvedValue({ balance: 5 });
  });

  function renderBrowsing(
    overrides: Partial<React.ComponentProps<typeof JobDetailDrawer>> = {},
  ): React.ComponentProps<typeof JobDetailDrawer> {
    const props: React.ComponentProps<typeof JobDetailDrawer> = {
      jobId: 'j1',
      summary: job('j1', 'Backend Engineer'),
      match: null,
      application: null,
      activeResumeId: null,
      canWrite: true,
      onClose: vi.fn(),
      onSave: vi.fn().mockResolvedValue(null),
      onMove: vi.fn(),
      onLinkVariant: vi.fn(),
      onPrepareInterview: vi.fn(),
      onOpenResumes: vi.fn(),
      position: { index: 1, total: 3 },
      onStep: vi.fn(),
      onNotInterested: vi.fn(),
      ...overrides,
    };
    render(<JobDetailDrawer {...props} />, { wrapper: MemoryRouter });
    return props;
  }

  it('steps to the previous and next role from the header and the keyboard', async () => {
    const props = renderBrowsing({ application: application() });
    const dialog = await screen.findByRole('dialog', { name: 'j1 role' });
    expect(within(dialog).getByText('2 of 3')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Previous role' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next role' }));
    expect(props.onStep).toHaveBeenNthCalledWith(1, -1);
    expect(props.onStep).toHaveBeenNthCalledWith(2, 1);

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    fireEvent.keyDown(window, { key: 'j' });
    fireEvent.keyDown(window, { key: 'k' });
    expect(vi.mocked(props.onStep!).mock.calls.slice(2)).toEqual([[1], [-1], [1], [-1]]);

    // Arrow keys in a form control belong to the control.
    const status = screen.getByLabelText(/In tracker/);
    fireEvent.keyDown(status, { key: 'ArrowRight' });
    fireEvent.keyDown(status, { key: 'j' });
    expect(props.onStep).toHaveBeenCalledTimes(6);
  });

  it('stops at the ends of the visible results', async () => {
    const props = renderBrowsing({ position: { index: 2, total: 3 } });
    await screen.findByRole('dialog', { name: 'j1 role' });
    expect(screen.getByText('3 of 3')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Next role' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(props.onStep).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(props.onStep).toHaveBeenCalledWith(-1);
  });

  it.each(['dialog', 'alertdialog'])('leaves keys to a %s stacked on top of it', async (role) => {
    const props = renderBrowsing();
    await screen.findByRole('dialog', { name: 'j1 role' });
    const stacked = document.createElement('div');
    stacked.setAttribute('role', role);
    stacked.setAttribute('aria-modal', 'true');
    document.body.append(stacked);
    try {
      fireEvent.keyDown(window, { key: 'ArrowRight' });
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(props.onStep).not.toHaveBeenCalled();
      expect(props.onClose).not.toHaveBeenCalled();
    } finally {
      stacked.remove();
    }
  });

  it('marks a role not interested from the header’s More menu or with h', async () => {
    const props = renderBrowsing();
    await screen.findByRole('dialog', { name: 'j1 role' });

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('button', { name: /^Not interested/ }));
    expect(props.onNotInterested).toHaveBeenCalledWith(expect.objectContaining({ id: 'j1' }));

    fireEvent.keyDown(window, { key: 'h' });
    expect(props.onNotInterested).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['Escape', () => fireEvent.keyDown(window, { key: 'Escape' }), 'onClose'],
    ['the backdrop', () => fireEvent.click(button('Close details')), 'onClose'],
    ['Close', () => fireEvent.click(button('Close')), 'onClose'],
    ['Previous role', () => fireEvent.click(button('Previous role')), 'onStep'],
    ['Next role', () => fireEvent.click(button('Next role')), 'onStep'],
    ['the right arrow', () => fireEvent.keyDown(window, { key: 'ArrowRight' }), 'onStep'],
    ['k', () => fireEvent.keyDown(window, { key: 'k' }), 'onStep'],
    ['h', () => fireEvent.keyDown(window, { key: 'h' }), 'onNotInterested'],
    [
      'Not interested',
      () => {
        fireEvent.click(button('More actions'));
        fireEvent.click(button(/^Not interested/));
      },
      'onNotInterested',
    ],
    [
      'Practice interview',
      () => {
        fireEvent.click(button('More actions'));
        fireEvent.click(button(/^Practice interview/));
      },
      'onPrepareInterview',
    ],
  ] as const)(
    'asks once before %s drops answers that were not sent',
    async (_name, leave, handler) => {
      mockFetchJob.mockResolvedValue({
        ok: true,
        job: {
          ...job('j1', 'j1 role'),
          applicationChannel: 'internal',
          description: 'Build reliable products.',
          contentHash: 'hash',
          screeningQuestions: [
            { id: 'why', question: 'Why this role?', type: 'text', required: true },
          ],
          events: [],
        },
      });
      const confirm = vi.fn(() => false);
      vi.stubGlobal('confirm', confirm);
      try {
        const props = renderBrowsing({ application: application() });
        const field = await screen.findByLabelText('Why this role?');

        fireEvent.change(field, { target: { value: 'I like the work' } });
        leave();
        await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
        await act(async () => {});
        expect(props[handler]).not.toHaveBeenCalled();
        expect((field as HTMLInputElement).value).toBe('I like the work');

        confirm.mockReturnValue(true);
        leave();
        await waitFor(() => expect(props[handler]).toHaveBeenCalledTimes(1));
        expect(confirm).toHaveBeenCalledTimes(2);

        fireEvent.change(field, { target: { value: '' } });
        leave();
        await waitFor(() => expect(props[handler]).toHaveBeenCalledTimes(2));
        expect(confirm).toHaveBeenCalledTimes(2);
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it('saves the role with s when it is not in the tracker yet', async () => {
    const props = renderBrowsing();
    await screen.findByRole('dialog', { name: 'j1 role' });
    fireEvent.keyDown(window, { key: 's' });
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith('j1'));
  });

  it('offers one Copy job link that copies the role’s own search link', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderBrowsing();
    const dialog = await screen.findByRole('dialog', { name: 'j1 role' });

    const copy = within(dialog).getAllByRole('button', { name: 'Copy job link' });
    expect(copy).toHaveLength(1);
    fireEvent.click(copy[0]!);
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/\/search\?job=j1$/)),
    );
  });

  it('does not carry “Link copied” over to the next role', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const props: React.ComponentProps<typeof JobDetailDrawer> = {
      jobId: 'j1',
      summary: job('j1', 'Backend Engineer'),
      match: null,
      application: null,
      activeResumeId: null,
      canWrite: true,
      onClose: vi.fn(),
      onSave: vi.fn().mockResolvedValue(null),
      onMove: vi.fn(),
      onLinkVariant: vi.fn(),
      onPrepareInterview: vi.fn(),
      onOpenResumes: vi.fn(),
    };
    const { rerender } = render(<JobDetailDrawer {...props} />);
    const dialog = await screen.findByRole('dialog', { name: 'j1 role' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Copy job link' }));
    await within(dialog).findByRole('button', { name: 'Link copied' });

    rerender(<JobDetailDrawer {...props} jobId="j2" summary={job('j2', 'Platform Engineer')} />);
    const next = await screen.findByRole('dialog', { name: 'j2 role' });
    expect(within(next).getByRole('button', { name: 'Copy job link' })).toBeTruthy();
  });

  it('says why Tailor resume is unavailable while viewing as a member', async () => {
    renderBrowsing({ canWrite: false, activeResumeId: 'r1' });
    const dialog = await screen.findByRole('dialog', { name: 'j1 role' });
    const tailor = within(dialog).getByRole('button', { name: 'Tailor' });
    expect((tailor as HTMLButtonElement).disabled).toBe(true);
    expect(tailor.getAttribute('title')).toBe('Read-only while viewing as this member');
  });

  it('shows the posted pay range in the header', async () => {
    renderBrowsing();
    const dialog = await screen.findByRole('dialog', { name: 'j1 role' });
    const pill = within(dialog).getByTitle(/^Compensation \$120K–\$150K per year/);
    expect(pill.textContent).toContain('$120K–$150K');
  });

  it('omits the pay pill when the posting states no pay', async () => {
    mockFetchJob.mockResolvedValue({
      ok: true,
      job: { ...job('j1', 'Backend Engineer'), description: 'x', contentHash: 'h', events: [] },
    });
    renderBrowsing();
    const dialog = await screen.findByRole('dialog', { name: 'Backend Engineer' });
    await waitFor(() => expect(within(dialog).queryByRole('status')).toBeNull());
    expect(within(dialog).queryByTitle(/^Compensation/)).toBeNull();
  });

  it('toggles a shortcut legend with ? and closes it with Escape before the dialog', async () => {
    const props = renderBrowsing();
    await screen.findByRole('dialog', { name: 'j1 role' });

    fireEvent.keyDown(window, { key: '?' });
    const legend = screen.getByRole('list', { name: 'Keyboard shortcuts' });
    expect(within(legend).getByText('Not interested')).toBeTruthy();
    expect(within(legend).getByText(/Previous \/ next role/)).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('list', { name: 'Keyboard shortcuts' })).toBeNull();
    expect(props.onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });
});

describe('JobDetailDrawer Open with Companion', () => {
  const cleanups: Array<() => void> = [];

  /** Answers the bridge like the extension's content script would. */
  function fakeCompanion(
    ping: Record<string, unknown>,
    openJob?: { ok: boolean; data?: Record<string, unknown>; error?: string },
  ) {
    const commands: Array<{ type: string; payload?: Record<string, unknown> }> = [];
    const listener = (event: MessageEvent) => {
      const msg = event.data as Record<string, unknown>;
      if (!msg || msg.source !== 'linearbits-web' || msg.channel !== 'linear-job-companion') return;
      commands.push(msg as { type: string; payload?: Record<string, unknown> });
      const body =
        msg.type === 'ping' ? { ok: true, data: ping } : msg.type === 'openJob' ? openJob : null;
      if (!body) return;
      window.postMessage(
        {
          source: 'linearbits-extension',
          channel: 'linear-job-companion',
          requestId: msg.requestId,
          ...body,
        },
        window.location.origin,
      );
    };
    window.addEventListener('message', listener);
    cleanups.push(() => window.removeEventListener('message', listener));
    return commands;
  }

  function renderDrawer() {
    return render(
      <JobDetailDrawer
        jobId="j1"
        summary={job('j1', 'Backend Engineer')}
        match={null}
        application={null}
        activeResumeId={null}
        canWrite={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onMove={vi.fn()}
        onLinkVariant={vi.fn()}
        onPrepareInterview={vi.fn()}
        onOpenResumes={vi.fn()}
      />,
    );
  }

  const modernPing = {
    installed: true,
    version: '0.7.0',
    connected: true,
    capabilities: ['openJob', 'companionStats', 'themeSync'],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchJob.mockResolvedValue({
      ok: true,
      job: {
        ...job('j1', 'Backend Engineer'),
        description: 'Build reliable products.',
        contentHash: 'hash',
        events: [],
      },
    });
    mockGetApplicantProfile.mockResolvedValue(null);
    mockListAnswers.mockResolvedValue([]);
    mockListCoverLetters.mockResolvedValue([]);
    mockGetCredits.mockResolvedValue({ balance: 5 });
  });

  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
    vi.restoreAllMocks();
  });

  it('opens the posting through the Companion when it announces openJob', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const commands = fakeCompanion(modernPing, {
      ok: true,
      data: { ok: true, opened: true, sidePanel: true },
    });
    renderDrawer();

    fireEvent.click(await screen.findByRole('button', { name: 'More actions' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Open with Companion/ }));
    await waitFor(() =>
      expect(commands.find((command) => command.type === 'openJob')?.payload).toEqual({
        url: 'https://example.com/j1',
        catalogJobId: 'j1',
        handoff: expect.objectContaining({
          jobId: 'j1',
          title: 'Backend Engineer',
          tab: 'apply',
        }),
      }),
    );
    expect(
      (
        commands.find((command) => command.type === 'openJob')?.payload as {
          handoff?: Record<string, unknown>;
        }
      )?.handoff,
    ).not.toHaveProperty('openFastTrack');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
    expect(open).not.toHaveBeenCalled();
  });

  it('falls back to a plain new tab when the Companion cannot open it', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    fakeCompanion(modernPing, { ok: false, error: 'Side panel unavailable' });
    renderDrawer();

    fireEvent.click(await screen.findByRole('button', { name: 'More actions' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Open with Companion/ }));
    await waitFor(() =>
      expect(open).toHaveBeenCalledWith('https://example.com/j1', '_blank', 'noopener'),
    );
  });

  it('shows no Companion button for an older extension without capabilities', async () => {
    const commands = fakeCompanion({ installed: true, version: '0.6.0', connected: true });
    renderDrawer();

    await screen.findByRole('link', { name: 'Apply' });
    await waitFor(() => expect(commands.some((command) => command.type === 'ping')).toBe(true));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    expect(screen.queryByRole('button', { name: /^Open with Companion/ })).toBeNull();
  });

  it('scans posting friction signals and persists private role notes per job', async () => {
    const switchOwner = (userId: string | null) =>
      setJobsAccountScope({
        configured: true,
        loading: false,
        impersonating: false,
        isAnonymous: false,
        userId,
      });
    switchOwner(noteAccount.userId);
    window.localStorage.removeItem('jobs.roleNote.v2.note-owner.j1');
    window.localStorage.setItem('jobs.roleNote.v2.other-account.j1', 'Other account private note');
    mockFetchJob.mockResolvedValue({
      ok: true,
      job: {
        ...job('j1', 'Backend Engineer'),
        description:
          'We need a rockstar ninja who thrives in a fast-paced environment with 24/7 on-call rotation and visa sponsorship available.',
        contentHash: 'hash',
        events: [],
      },
    });
    const rendered = renderDrawer();

    const card = await screen.findByTestId('job-friction-and-notes-card');
    expect(card.textContent).toContain('On-call rotation');
    expect(card.textContent).toContain('Visa sponsorship mentioned');

    const noteInput = within(card).getByLabelText('Private role note') as HTMLTextAreaElement;
    expect(noteInput.value).toBe('');
    fireEvent.change(noteInput, {
      target: { value: 'Ask hiring manager about on-call rotation.' },
    });
    expect(window.localStorage.getItem('jobs.roleNote.v2.note-owner.j1')).toBe(
      'Ask hiring manager about on-call rotation.',
    );
    rendered.unmount();
    noteAccount.userId = 'other-account';
    try {
      switchOwner(noteAccount.userId);
      renderDrawer();
      const otherCard = await screen.findByTestId('job-friction-and-notes-card');
      expect(
        (within(otherCard).getByLabelText('Private role note') as HTMLTextAreaElement).value,
      ).toBe('Other account private note');
    } finally {
      noteAccount.userId = 'note-owner';
      switchOwner(null);
    }
  });

  it('shows AI Apply · Pro on Free plan and opens Pro upgrade instead of queuing', async () => {
    noteAccount.plan = 'free';
    mockStartUpgrade.mockReset();
    try {
      render(
        <MemoryRouter>
          <JobDetailDrawer
            jobId="j1"
            summary={job('j1', 'Backend Engineer')}
            match={null}
            application={application()}
            activeResumeId={null}
            canWrite={true}
            onClose={vi.fn()}
            onSave={vi.fn()}
            onMove={vi.fn()}
            onLinkVariant={vi.fn()}
            onPrepareInterview={vi.fn()}
            onOpenResumes={vi.fn()}
            onApplicationUpdated={vi.fn()}
          />
        </MemoryRouter>,
      );
      const proBtn = await screen.findByRole('button', { name: 'AI Apply · Pro' });
      fireEvent.click(proBtn);
      expect(mockStartUpgrade).toHaveBeenCalledTimes(1);
    } finally {
      noteAccount.plan = 'pro';
    }
  });
});
