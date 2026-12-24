// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AIApplySetupPanel } from '@jobs/shell/apply/ai-apply/AIApplySetupPanel';
import { ApplicationPortalCard } from './ApplicationPortalCard';
import { AcceptOfferDialog } from './AcceptOfferDialog';
import { QuickAddDialog } from './QuickAddForm';
import { ResumePerformanceCard } from './ResumePerformanceCard';
import type { AIApplyOverview } from '@jobs/shell/apply/ai-apply/aiApplyApi';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';

const apiMocks = vi.hoisted(() => ({
  updateAIApplyCredentials: vi.fn(),
  revealAIApplyDefaultPassword: vi.fn(),
  createSiteAccount: vi.fn(),
  revealSiteAccountPassword: vi.fn(),
  updateSiteAccount: vi.fn(),
  updateSiteAccountPassword: vi.fn(),
  deleteSiteAccount: vi.fn(),
  getApplicationPortal: vi.fn(),
  acceptApplicationOffer: vi.fn(),
  recommendResumes: vi.fn(),
  getResumeApplicationStats: vi.fn(),
  queueAIApply: vi.fn(),
}));

const dispatchMock = vi.hoisted(() => ({
  dispatchAIApply: vi.fn(),
  formatDispatchToast: vi.fn(() => ({ text: 'Queued for AI Apply.' })),
}));

vi.mock('@jobs/shell/apply/ai-apply/aiApplyApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/shell/apply/ai-apply/aiApplyApi')>();
  return {
    ...actual,
    ...apiMocks,
  };
});

vi.mock('@jobs/shell/apply/ai-apply/aiApplyActions', () => dispatchMock);
const plan = vi.hoisted(() => ({
  jobsLeft: null as { left: number; limit: number } | null,
  upgrade: vi.fn(),
}));
vi.mock('@jobs/hooks/useDailyJobsLeft', () => ({ useDailyJobsLeft: () => plan.jobsLeft }));
vi.mock('@jobs/hooks/useUpgradeCheckout', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/hooks/useUpgradeCheckout')>()),
  useUnlimitedJobsUpgrade: () => plan.upgrade,
}));

vi.mock('@jobs/shell/jobs/data/featuresApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/featuresApi')>()),
  listJobMutes: vi.fn().mockResolvedValue([]),
  upsertJobMute: vi.fn(),
  deleteJobMute: vi.fn(),
}));

vi.mock('@jobs/shell/apply/ai-apply/RejectionPatternsCard', () => ({
  RejectionPatternsCard: () => null,
}));

vi.mock('@jobs/shell/apply/ai-apply/AIApplyProvidersCard', () => ({
  AIApplyProvidersCard: () => null,
}));

vi.mock('@jobs/shell/hub/shared/useCompanionBridge', () => ({
  useCompanionBridge: () => ({
    state: { installed: true, connected: true, aiApplyPermission: true },
    runAiApplyNow: vi.fn().mockResolvedValue({}),
  }),
}));

vi.mock('@jobs/shell/resumes/data/resumesApi', () => ({
  listResumesResult: vi.fn().mockResolvedValue({
    ok: true,
    data: [
      { id: 'res-backend', title: 'Senior Backend SWE (Go)' },
      { id: 'res-frontend', title: 'Senior Frontend SWE (React)' },
    ],
  }),
}));

function makeOverview(overrides: Partial<AIApplyOverview['identity']> = {}): AIApplyOverview {
  return {
    settings: { enabled: true, mode: 'manual', acceptRequiredConsents: false },
    identity: {
      email: 'ahmed@careers.linearbits.com',
      username: 'ahmed1234',
      inboxStatus: 'active',
      forwardsTo: 'forwarding@example.test',
      secretsReady: true,
      hasCustomPassword: false,
      ...overrides,
    },
    runner: { connected: true },
    counts: {},
    runs: [],
    accounts: [],
    credits: { balance: 25, monthly: 50 },
    entitled: true,
    accountSites: ['Workday', 'iCIMS'],
    aiAvailable: true,
  };
}

function makeApp(overrides: Partial<Application> = {}): Application {
  return {
    id: 'app-1',
    jobId: 'job-1',
    status: 'offer',
    notes: '',
    resumeId: 'res-backend',
    resumeVariantId: null,
    jobTitle: 'Senior Backend Engineer',
    jobCompany: 'Datadog',
    job: null,
    appliedAt: '2026-11-10T00:00:00Z',
    createdAt: '2026-11-10T00:00:00Z',
    updatedAt: '2026-11-18T00:00:00Z',
    ...overrides,
  };
}

describe('End-to-end Senior SWE job pipeline UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('saves shared employer-portal username & password and pre-adds a per-site override in Setup', async () => {
    apiMocks.updateAIApplyCredentials.mockResolvedValue({
      email: 'ahmed@careers.linearbits.com',
      username: 'ahmed.swe',
      inboxStatus: 'active',
      secretsReady: true,
      hasCustomPassword: true,
    });
    apiMocks.createSiteAccount.mockResolvedValue({
      id: 'acct-1',
      siteKey: 'workday:stripe.wd5.myworkdayjobs.com',
      siteLabel: 'Stripe (Workday)',
      loginUrl: 'https://stripe.wd5.myworkdayjobs.com/en-US/Stripe',
      username: 'ahmed.stripe',
      status: 'verified',
      createdBy: 'user',
      createdAt: '2026-11-19T00:00:00Z',
      updatedAt: '2026-11-19T00:00:00Z',
    });
    const onReload = vi.fn();

    render(
      <MemoryRouter>
        <AIApplySetupPanel overview={makeOverview()} onReload={onReload} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Set my username & password/i }));
    fireEvent.change(screen.getByLabelText(/Preferred portal username/i), {
      target: { value: 'ahmed.swe' },
    });
    fireEvent.change(screen.getByLabelText(/Shared portal password/i), {
      target: { value: 'MyStrongPass2026!' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save credentials/i }));

    await waitFor(() =>
      expect(apiMocks.updateAIApplyCredentials).toHaveBeenCalledWith({
        username: 'ahmed.swe',
        password: 'MyStrongPass2026!',
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: /Add portal login/i }));
    fireEvent.change(screen.getByLabelText(/Employer portal URL/i), {
      target: { value: 'https://stripe.wd5.myworkdayjobs.com/en-US/Stripe' },
    });
    fireEvent.change(screen.getByLabelText(/Username or email/i), {
      target: { value: 'ahmed.stripe' },
    });
    fireEvent.change(screen.getByLabelText(/^Password$/i), {
      target: { value: 'StripePass99!' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save portal login/i }));

    await waitFor(() =>
      expect(apiMocks.createSiteAccount).toHaveBeenCalledWith({
        loginUrl: 'https://stripe.wd5.myworkdayjobs.com/en-US/Stripe',
        username: 'ahmed.stripe',
        password: 'StripePass99!',
      }),
    );
    expect(onReload).toHaveBeenCalled();
  });

  it('keeps an explicit catalog résumé choice over a late Auto-pick and resets AI Apply for manual leads', async () => {
    const jobId = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';
    let finish!: (value: unknown) => void;
    apiMocks.recommendResumes.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const onAddJob = vi.fn().mockResolvedValue({ ok: true, created: true, status: 'saved' });
    render(
      <MemoryRouter>
        <QuickAddDialog
          signedIn
          canAIApply
          onAddJob={onAddJob}
          onAddUrl={vi.fn()}
          onDone={vi.fn()}
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('Job link'), {
      target: { value: 'https://jobs.example.com/old' },
    });
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'Previous role' } });
    fireEvent.change(screen.getByLabelText('Job link'), { target: { value: jobId } });
    fireEvent.click(screen.getByLabelText(/Import & AI Apply/i));
    fireEvent.click(screen.getByRole('radio', { name: /Manual \/ recruiter lead/i }));
    expect((screen.getByRole('radio', { name: 'Saved' }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: /From job link/i }));
    const select = await screen.findByLabelText('Résumé version');
    fireEvent.click(screen.getByRole('button', { name: /Auto-pick best fit/i }));
    expect(apiMocks.recommendResumes).toHaveBeenCalledWith({ jobId });
    fireEvent.change(select, { target: { value: 'res-frontend' } });
    await act(async () =>
      finish({ recommendations: [{ resumeId: 'res-backend', title: 'Backend' }] }),
    );
    fireEvent.submit(screen.getByRole('form', { name: 'Add an application from a link' }));
    await waitFor(() =>
      expect(onAddJob).toHaveBeenCalledWith(jobId, { resumeId: 'res-frontend', status: 'saved' }),
    );
    expect(dispatchMock.dispatchAIApply).not.toHaveBeenCalled();
  });

  it('imports an external URL with auto-matched résumé version and triggers AI Apply', async () => {
    apiMocks.recommendResumes.mockResolvedValue({
      recommendedResumeId: 'res-backend',
      recommendedRoleName: 'Backend Systems',
      recommendations: [
        {
          resumeId: 'res-backend',
          title: 'Senior Backend SWE (Go)',
          roleName: 'Backend Systems',
          score: 91,
          verdict: 'Excellent fit',
          matchedSkills: ['Go', 'PostgreSQL'],
          missingSkills: [],
          isActive: true,
          roleMatched: true,
        },
      ],
    });
    dispatchMock.dispatchAIApply.mockResolvedValue({
      queued: [{ id: 'run-1', status: 'queued', channel: 'browser' }],
      newlyQueued: 1,
      skipped: [],
      emailSentCount: 0,
      browserQueuedCount: 1,
      autoResumed: false,
      wakeOutcome: 'woken',
    });

    const onAddUrl = vi.fn().mockResolvedValue({
      ok: true,
      created: true,
      status: 'saved',
      application: makeApp({ id: 'app-ext-1', status: 'saved' }),
    });
    const onDone = vi.fn();

    render(
      <MemoryRouter>
        <QuickAddDialog
          signedIn
          canAIApply
          onAddJob={vi.fn()}
          onAddUrl={onAddUrl}
          onDone={onDone}
          onClose={vi.fn()}
        />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/Job link/i), {
      target: { value: 'https://boards.greenhouse.io/datadog/jobs/42' },
    });
    fireEvent.change(screen.getByLabelText(/^Role$/i), {
      target: { value: 'Senior Backend Engineer' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Auto-pick best fit/i }));
    await screen.findByText(/Picked Senior Backend SWE \(Go\) \(Backend Systems\) · 91% fit/i);

    fireEvent.click(screen.getByLabelText(/Import & AI Apply/i));
    fireEvent.click(screen.getByRole('button', { name: /Import & AI Apply/i }));

    await waitFor(() =>
      expect(onAddUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://boards.greenhouse.io/datadog/jobs/42',
          title: 'Senior Backend Engineer',
          resumeId: 'res-backend',
          status: 'saved',
        }),
      ),
    );
    await waitFor(() =>
      expect(dispatchMock.dispatchAIApply).toHaveBeenCalledWith(
        expect.objectContaining({
          applicationIds: ['app-ext-1'],
          resumeId: 'res-backend',
        }),
      ),
    );
    expect(onDone).toHaveBeenCalledWith('Queued for AI Apply.', 'good');
  });

  it('closes without asking once the job was added, though AI Apply failed', async () => {
    dispatchMock.dispatchAIApply.mockRejectedValue(new Error('offline'));
    const onAddUrl = vi.fn().mockResolvedValue({
      ok: true,
      created: true,
      status: 'saved',
      application: makeApp({ id: 'app-ext-1', status: 'saved' }),
    });
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    const onClose = vi.fn();
    render(
      <MemoryRouter>
        <QuickAddDialog
          signedIn
          canAIApply
          onAddJob={vi.fn()}
          onAddUrl={onAddUrl}
          onDone={vi.fn()}
          onClose={onClose}
        />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText(/Job link/i), {
      target: { value: 'https://boards.greenhouse.io/datadog/jobs/42' },
    });
    fireEvent.change(screen.getByLabelText(/^Role$/i), { target: { value: 'Engineer' } });
    fireEvent.click(screen.getByLabelText(/Import & AI Apply/i));
    fireEvent.click(screen.getByRole('button', { name: /Import & AI Apply/i }));
    await screen.findByText('Saved to pipeline, but AI Apply failed: offline');

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(confirm).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('asks before the Pro offer drops a typed link', async () => {
    plan.jobsLeft = { left: 2, limit: 20 };
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    const onClose = vi.fn();
    render(
      <MemoryRouter>
        <QuickAddDialog
          signedIn
          onAddJob={vi.fn()}
          onAddUrl={vi.fn()}
          onDone={vi.fn()}
          onClose={onClose}
        />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText(/Job link/i), {
      target: { value: 'https://boards.greenhouse.io/datadog/jobs/42' },
    });
    const offer = screen.getByRole('button', { name: 'Go unlimited with Pro' });
    await act(async () => void fireEvent.click(offer));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(plan.upgrade).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    await act(async () => void fireEvent.click(offer));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(plan.upgrade).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
    plan.jobsLeft = null;
  });

  it('surfaces employer portal login, inbox link, and shared credentials inside ApplicationPortalCard', async () => {
    apiMocks.getApplicationPortal.mockResolvedValue({
      siteKey: 'workday:datadog.wd5.myworkdayjobs.com',
      siteLabel: 'Datadog (Workday)',
      portalUrl: 'https://datadog.wd5.myworkdayjobs.com/en-US/Datadog',
      atsProvider: 'workday',
      portalAccount: null,
      defaultCredentials: {
        email: 'ahmed@careers.linearbits.com',
        username: 'ahmed.swe',
        hasCustomPassword: true,
        secretsReady: true,
      },
    });
    apiMocks.revealAIApplyDefaultPassword.mockResolvedValue('MyStrongPass2026!');

    render(
      <MemoryRouter>
        <ApplicationPortalCard applicationId="app-1" />
      </MemoryRouter>,
    );

    await screen.findByText('Datadog (Workday)');
    expect(screen.getByText('ahmed@careers.linearbits.com')).toBeTruthy();
    expect(screen.getByText('ahmed.swe')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Open portal/i }).getAttribute('href')).toBe(
      'https://datadog.wd5.myworkdayjobs.com/en-US/Datadog',
    );
    expect(screen.getByRole('link', { name: /Portal emails/i })).toBeTruthy();
  });

  it('shows retry error, Email only, and Weak password states in ApplicationPortalCard', async () => {
    apiMocks.getApplicationPortal.mockRejectedValueOnce(new Error('network down'));
    const { rerender } = render(
      <MemoryRouter>
        <ApplicationPortalCard applicationId="app-err" />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();

    apiMocks.getApplicationPortal.mockResolvedValueOnce({
      siteKey: '',
      siteLabel: 'Employer portal',
      portalUrl: '',
      atsProvider: '',
      portalAccount: null,
      defaultCredentials: {
        email: 'ahmed@careers.linearbits.com',
        username: 'ahmed.swe',
        hasCustomPassword: false,
        sharedPasswordWeak: false,
        secretsReady: false,
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Email only')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Save portal login/i })).toBeNull();

    apiMocks.getApplicationPortal.mockResolvedValueOnce({
      siteKey: '',
      siteLabel: 'Acme portal',
      portalUrl: '',
      atsProvider: '',
      portalAccount: null,
      defaultCredentials: {
        email: 'ahmed@careers.linearbits.com',
        username: 'ahmed.swe',
        hasCustomPassword: true,
        sharedPasswordWeak: true,
        secretsReady: true,
      },
    });
    rerender(
      <MemoryRouter>
        <ApplicationPortalCard applicationId="app-weak" />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Weak password')).toBeTruthy();
    expect(screen.getByText(/too short or too common/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Save portal login/i }));
    const urlInput = screen.getByLabelText('Portal URL') as HTMLInputElement;
    expect(urlInput.required).toBe(true);
    const pwInput = screen.getByLabelText('Password') as HTMLInputElement;
    fireEvent.change(pwInput, { target: { value: 'temp-secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: /Save portal login/i }));
    expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe('');
  });

  it('completes the search with AcceptOfferDialog and summarizes résumé performance', async () => {
    apiMocks.acceptApplicationOffer.mockResolvedValue({
      application: makeApp({ status: 'accepted' }),
      acceptedAt: '2026-11-19T12:00:00Z',
      aiApplyPaused: true,
      canceledRuns: 2,
      withdrawnCount: 3,
      withdrawnIds: ['app-2', 'app-3', 'app-4'],
    });
    const onAccepted = vi.fn();

    render(
      <MemoryRouter>
        <AcceptOfferDialog
          app={makeApp()}
          otherOpenCount={3}
          onAccepted={onAccepted}
          onClose={vi.fn()}
        />
        <ResumePerformanceCard
          applications={[
            makeApp({ id: 'a1', status: 'accepted', resumeId: 'res-backend' }),
            makeApp({ id: 'a2', status: 'applied', resumeId: 'res-backend' }),
            makeApp({ id: 'a3', status: 'rejected', resumeId: 'res-frontend' }),
          ]}
          resumes={[
            { id: 'res-backend', title: 'Backend Go SWE' } as never,
            { id: 'res-frontend', title: 'Frontend React SWE' } as never,
          ]}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Backend Go SWE')).toBeTruthy();
    expect(screen.getByText('Frontend React SWE')).toBeTruthy();

    fireEvent.click(screen.getByLabelText(/Withdraw 3 other open applications/i));
    fireEvent.click(screen.getByRole('button', { name: /^Accept offer$/i }));

    await waitFor(() =>
      expect(apiMocks.acceptApplicationOffer).toHaveBeenCalledWith(
        'app-1',
        expect.objectContaining({
          pauseAIApply: true,
          withdrawOtherOpen: true,
        }),
      ),
    );
    expect(onAccepted).toHaveBeenCalled();
  });
});
