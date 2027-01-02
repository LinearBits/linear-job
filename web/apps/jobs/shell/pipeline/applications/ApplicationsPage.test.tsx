/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { apiUrl } from '@linearbits/shared/api/request';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import type { AIApplyOpenApplication } from '@jobs/shell/apply/ai-apply/aiApplyApi';
import type { ApplicationEventsMessage } from './applicationEvents';

const auth = vi.hoisted(() => ({
  loading: false,
  impersonating: false,
  userId: 'u1',
  identityEpoch: 1,
  profile: { id: 'u1' },
}));
const api = vi.hoisted(() => ({
  platformFetchResult: vi.fn(),
  updateApplication: vi.fn(),
  createApplication: vi.fn(),
  deleteApplication: vi.fn(),
  deleteApplicationResult: vi.fn().mockResolvedValue({ ok: true, data: null }),
  getApplication: vi.fn(),
  fetchJob: vi.fn(),
  track: vi.fn(),
  push: vi.fn(),
  queueAIApply: vi.fn(),
  getAIApplyOpenApplications: vi.fn(async (): Promise<AIApplyOpenApplication[]> => []),
  subscribeApplications: vi.fn((_listener: (event: ApplicationEventsMessage) => void) => () => {}),
  listInterviewEvents: vi.fn(async (): Promise<InterviewEvent[]> => []),
  listMailThreads: vi.fn(async () => ({ threads: [], total: 0, unread: 0 })),
  listApplicationMail: vi.fn(async () => []),
  triggerDownload: vi.fn(),
  jobsLeft: vi.fn((): { left: number; limit: number } | null => null),
}));

vi.mock('@/platform/session/authContext', () => ({
  useAuth: () => auth,
  useAuthOptional: () => auth,
}));
vi.mock('@/shell/auth/AuthButton', () => ({ AuthButton: () => null }));
vi.mock('./applicationEvents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./applicationEvents')>()),
  subscribeApplicationEvents: api.subscribeApplications,
}));
vi.mock('@/hooks/useEntitlements', () => ({ useEntitlements: () => ({ can: () => true }) }));
vi.mock('@jobs/shell/apply/ai-apply/aiApplyApi', () => ({
  queueAIApply: api.queueAIApply,
  getAIApplyOpenApplications: api.getAIApplyOpenApplications,
}));
vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => ({ push: api.push }) }));
vi.mock('@/lib/analytics/track', () => ({ track: api.track }));
vi.mock('@/lib/utils/useMediaQuery', () => ({ useMediaQuery: () => true }));
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));
vi.mock('@jobs/hooks/useDailyJobsLeft', () => ({ useDailyJobsLeft: () => api.jobsLeft() }));
vi.mock('@jobs/platform/api/platformClient', () => ({
  platformFetchResult: api.platformFetchResult,
  platformFetch: vi.fn().mockResolvedValue(null),
}));
vi.mock('@jobs/shell/resumes/data/resumesApi', () => ({
  listResumesResult: vi.fn(async () => ({ ok: true, data: [] })),
}));
vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({
  updateApplication: api.updateApplication,
  createApplication: api.createApplication,
  deleteApplication: api.deleteApplication,
  deleteApplicationResult: api.deleteApplicationResult,
  getApplication: api.getApplication,
  fetchJob: api.fetchJob,
  listFollowUps: vi.fn().mockResolvedValue([]),
  listContacts: vi.fn().mockResolvedValue([]),
}));
vi.mock('@jobs/shell/jobs/data/featuresApi', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getApplicationOffer: vi.fn().mockResolvedValue(null),
  getPipelineVelocity: vi.fn().mockResolvedValue(null),
  listFollowUpQueue: vi.fn().mockResolvedValue([]),
  getWeeklyCareerReport: vi.fn().mockResolvedValue(null),
  buildNegotiationPlan: vi.fn().mockResolvedValue({ ok: false }),
}));
vi.mock('@jobs/shell/hub/shared/hubUi', () => ({ CompanyAvatar: () => null }));
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listInterviewEvents: api.listInterviewEvents,
  listMailThreads: api.listMailThreads,
}));
vi.mock('../inbox/mailActionsApi', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listApplicationMail: api.listApplicationMail,
}));
vi.mock('@jobs/shell/hub/resume-lab/applicantKitExport', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  triggerDownload: api.triggerDownload,
}));
vi.mock('../useSchedulingAvailable', () => ({ useSchedulingAvailable: () => false }));
vi.mock('./CredentialPicker', () => ({
  CredentialPicker: () => null,
  credentialNoteLine: () => '',
}));

import { ApplicationsPage } from './ApplicationsPage';
import { interviewWhen } from './trackerSignals';

const UPDATED_AT = '2026-11-01T00:00:00Z';

function app(id: string, status: Application['status']): Application {
  return {
    id,
    jobId: `job-${id}`,
    status,
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: `Role ${id}`,
    jobCompany: 'Acme',
    job: null,
    appliedAt: null,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: UPDATED_AT,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();

function scheduled(applicationId: string, inDays: number): InterviewEvent {
  return {
    id: `iv-${applicationId}`,
    threadId: 't1',
    applicationId,
    status: 'scheduled',
    title: 'Phone screen',
    counterpart: '',
    summary: '',
    confidence: 100,
    startsAt: new Date(Date.now() + inDays * DAY_MS).toISOString(),
    createdAt: daysAgo(1),
    updatedAt: daysAgo(1),
  };
}

function serve(rows: Application[]) {
  api.platformFetchResult.mockResolvedValue({
    ok: true,
    status: 200,
    data: { applications: rows, total: rows.length, limit: 100, offset: 0 },
  });
}

function NavProbe() {
  const type = useNavigationType();
  const { search } = useLocation();
  return <p data-testid="nav">{`${type} ${search}`.trim()}</p>;
}

function pageTree(path = '/jobs/pipeline') {
  return (
    <MemoryRouter initialEntries={[path]}>
      <ApplicationsPage />
      <NavProbe />
    </MemoryRouter>
  );
}

function renderPage(path = '/jobs/pipeline') {
  return render(pageTree(path));
}

function closeSheet(name: string) {
  const dialog = screen.getByRole('dialog', { name });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
}

/** Opens the Signals pill's panel. */
async function openSignals() {
  fireEvent.click(await screen.findByRole('button', { name: /^Signals/ }));
  return screen.findByRole('dialog', { name: 'Signals' });
}

const PREFS_KEY = 'linearbits:jobs:ui-prefs:v1';

function storedSnoozes(): Record<string, string> {
  const raw = window.localStorage.getItem(PREFS_KEY);
  return raw
    ? ((JSON.parse(raw) as { snoozedApplications?: Record<string, string> }).snoozedApplications ??
        {})
    : {};
}

describe('ApplicationsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // clearAllMocks keeps implementations: one test's AI Apply queue must not leak into the next.
    api.getAIApplyOpenApplications.mockResolvedValue([]);
    window.localStorage.removeItem(PREFS_KEY);
    auth.impersonating = false;
    auth.userId = 'u1';
    auth.identityEpoch = 1;
    auth.profile = { id: 'u1' };
  });
  afterEach(() => cleanup());

  it('fetches a requested page beyond the first server batch and selects only that page', async () => {
    const rows = Array.from({ length: 125 }, (_, index) =>
      app(String(index).padStart(3, '0'), 'applied'),
    );
    api.platformFetchResult.mockImplementation(async (url: string) => {
      const offset = Number(new URL(url, 'http://localhost').searchParams.get('offset') ?? 0);
      return {
        ok: true,
        status: 200,
        data: { applications: rows.slice(offset, offset + 100), total: 125, limit: 100, offset },
      };
    });
    renderPage('/jobs/pipeline?page=5');
    expect(await screen.findByText('101–125 of 125 applications')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Role \d+ at Acme,/ })).toHaveLength(25);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all visible applications' }));
    expect(screen.getByText('25 selected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'First page' }));
    expect(await screen.findByText('1–25 of 125 applications')).toBeTruthy();
    expect(screen.queryByText('25 selected')).toBeNull();
    const pageField = screen.getByRole('spinbutton', { name: 'Go to application page' });
    fireEvent.change(pageField, { target: { value: '3' } });
    fireEvent.blur(pageField);
    expect(screen.getByText('1–25 of 125 applications')).toBeTruthy();
    fireEvent.submit(screen.getByRole('form', { name: 'Choose an application page' }));
    expect(await screen.findByText('51–75 of 125 applications')).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Applications per page' }), {
      target: { value: '50' },
    });
    expect(await screen.findByText('1–50 of 125 applications')).toBeTruthy();
    expect(screen.getByTestId('nav').textContent).toContain('size=50');
    expect(screen.getByTestId('nav').textContent).not.toContain('page=');
  });

  it('resets pagination when an advanced filter changes and clears filters without losing page size', async () => {
    serve(
      Array.from({ length: 60 }, (_, index) => ({
        ...app(String(index), 'applied'),
        notes: 'Imported from AIApply.',
      })),
    );
    renderPage('/jobs/pipeline?page=2&size=25&source=aiapply');
    expect(await screen.findByText('26–50 of 60 applications')).toBeTruthy();
    const source = screen.getByRole('button', {
      name: 'Remove tracker filter Imported from AIApply',
    });
    fireEvent.click(source);
    expect(await screen.findByText('1–25 of 60 applications')).toBeTruthy();
    expect(screen.getByTestId('nav').textContent).not.toContain('source=');
    fireEvent.click(screen.getByRole('button', { name: /^Filters/ }));
    const filters = await screen.findByRole('dialog', { name: 'Filters' });
    fireEvent.change(within(filters).getByRole('combobox', { name: 'Filter by notes' }), {
      target: { value: 'no' },
    });
    await waitFor(() => expect(screen.getByTestId('nav').textContent).not.toContain('page='));
    fireEvent.click(within(filters).getByRole('button', { name: 'Clear all filters' }));
    expect(await screen.findByText('1–25 of 60 applications')).toBeTruthy();
    expect(screen.getByTestId('nav').textContent).toBe('REPLACE ?size=25');
  });

  it('lets users remove an unsupported filter from a shared URL', async () => {
    serve([app('1', 'applied')]);
    renderPage('/jobs/pipeline?notes=__proto__');
    const filter = await screen.findByRole('button', {
      name: 'Remove tracker filter Unknown notes filter',
    });
    fireEvent.click(filter);
    expect(screen.getByTestId('nav').textContent).not.toContain('notes=');
  });

  it('drops the old account’s board when a new session takes over', async () => {
    let resolveOld: (result: {
      ok: true;
      status: number;
      data: { applications: Application[]; total: number; limit: number; offset: number };
    }) => void = () => {};
    api.platformFetchResult
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { applications: [app('new', 'saved')], total: 1, limit: 100, offset: 0 },
      });
    const view = renderPage();
    await waitFor(() => expect(api.platformFetchResult).toHaveBeenCalledTimes(1));
    auth.userId = 'u2';
    auth.profile = { id: 'u2' };
    auth.identityEpoch = 2;
    view.rerender(pageTree());
    expect(await screen.findByRole('button', { name: /^Role new at Acme, Saved/ })).toBeTruthy();
    await act(async () => {
      resolveOld({
        ok: true,
        status: 200,
        data: { applications: [app('old', 'saved')], total: 1, limit: 100, offset: 0 },
      });
    });
    expect(screen.queryByRole('button', { name: /^Role old at Acme/ })).toBeNull();
  });

  it('moves a card optimistically and records the move', async () => {
    serve([app('a', 'saved')]);
    api.updateApplication.mockResolvedValue({ ok: true, data: app('a', 'in_progress') });
    renderPage();

    const card = await screen.findByRole('button', { name: /^Role a at Acme, Saved/ });
    fireEvent.keyDown(card, { key: 'ArrowRight', shiftKey: true });

    expect(
      await screen.findByRole('button', { name: /^Role a at Acme, In progress/ }),
    ).toBeTruthy();
    expect(api.updateApplication).toHaveBeenCalledWith('a', {
      status: 'in_progress',
      expectedUpdatedAt: UPDATED_AT,
    });
    expect(api.track).toHaveBeenCalledWith('jobs_application_move', { signed_in: 'yes' });
    expect(api.track).not.toHaveBeenCalledWith('jobs_apply', expect.anything());

    await waitFor(() =>
      expect(api.push).toHaveBeenCalledWith('Moved Role a to In progress.', 'info'),
    );
  });

  it('says the stage set elsewhere was kept, with no Undo and no move recorded, when the member uses theirs', async () => {
    const applied = { ...app('a', 'applied'), appliedAt: '2026-11-02T00:00:00Z' };
    serve([applied]);
    const theirs = { ...applied, status: 'rejected' as const, updatedAt: '2026-11-03T00:00:00Z' };
    api.updateApplication.mockResolvedValue({
      ok: false,
      status: 409,
      error: 'conflict',
      conflict: theirs,
    });
    renderPage();

    fireEvent.keyDown(await screen.findByRole('button', { name: /^Role a at Acme, Applied/ }), {
      key: 'ArrowRight',
      shiftKey: true,
    });
    const dialog = await screen.findByRole('dialog', {
      name: 'This application changed somewhere else',
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use theirs' }));

    await waitFor(() =>
      expect(api.push).toHaveBeenCalledWith('Kept the stage Role a was given elsewhere.', 'info'),
    );
    expect(api.push.mock.calls.some(([text]) => String(text).startsWith('Moved'))).toBe(false);
    expect(api.track).not.toHaveBeenCalledWith('jobs_application_move', expect.anything());
    expect(api.updateApplication).toHaveBeenCalledOnce();
  });

  it('counts a bulk move the member resolved as theirs as kept, not moved', async () => {
    const applied = (id: string) => ({ ...app(id, 'applied'), appliedAt: '2026-11-02T00:00:00Z' });
    serve([applied('a'), applied('b')]);
    api.updateApplication.mockImplementation(async (id: string) =>
      id === 'a'
        ? { ok: true, data: { ...applied('a'), status: 'interviewing' } }
        : {
            ok: false,
            status: 409,
            error: 'conflict',
            conflict: { ...applied('b'), status: 'rejected', updatedAt: '2026-11-03T00:00:00Z' },
          },
    );
    renderPage();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Role a at Acme' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Role b at Acme' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Bulk move selected applications' }), {
      target: { value: 'interviewing' },
    });
    const dialog = await screen.findByRole('dialog', {
      name: 'This application changed somewhere else',
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use theirs' }));

    await waitFor(() =>
      expect(api.push).toHaveBeenCalledWith(
        'Moved 1 role to Interviewing. 1 role kept the stage set elsewhere.',
        'good',
        expect.objectContaining({ label: 'Undo' }),
      ),
    );
    const moves = api.track.mock.calls.filter(([event]) => event === 'jobs_application_move');
    expect(moves).toHaveLength(1);
  });

  it('undoes a plain stage move, but not one the role has moved on from', async () => {
    const applied = { ...app('a', 'applied'), appliedAt: '2026-11-02T00:00:00Z' };
    serve([applied]);
    api.updateApplication.mockResolvedValue({
      ok: true,
      data: { ...applied, status: 'interviewing' },
    });
    renderPage();

    fireEvent.keyDown(await screen.findByRole('button', { name: /^Role a at Acme, Applied/ }), {
      key: 'ArrowRight',
      shiftKey: true,
    });
    await waitFor(() =>
      expect(api.push).toHaveBeenCalledWith(
        'Moved Role a to Interviewing.',
        'info',
        expect.objectContaining({ label: 'Undo' }),
      ),
    );
    const undo = api.push.mock.calls[0]![2] as { onClick: () => void };

    // A failed undo reports the error, never "moved back".
    api.updateApplication.mockResolvedValueOnce({ ok: false, status: 500, error: 'Server error' });
    undo.onClick();
    await waitFor(() => expect(api.push).toHaveBeenCalledWith('Server error', 'bad'));
    expect(screen.getByRole('status', { name: 'Pipeline action' }).textContent).toBe(
      'Could not move Role a.',
    );

    api.updateApplication.mockResolvedValueOnce({ ok: true, data: applied });
    undo.onClick();
    await waitFor(() =>
      expect(api.updateApplication).toHaveBeenLastCalledWith('a', {
        status: 'applied',
        expectedUpdatedAt: UPDATED_AT,
      }),
    );
    expect(await screen.findByRole('button', { name: /^Role a at Acme, Applied/ })).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Pipeline action' }).textContent).toBe(
        'Moved Role a back to Applied.',
      ),
    );

    // The same toast clicked again: the role is no longer where that move put it.
    const calls = api.updateApplication.mock.calls.length;
    undo.onClick();
    await waitFor(() =>
      expect(api.push).toHaveBeenCalledWith(
        'Role a has moved since, so there is nothing to undo.',
        'info',
      ),
    );
    expect(api.updateApplication.mock.calls.length).toBe(calls);
  });

  it('marks a rejected role withdrawn from the toast only while it is still rejected', async () => {
    const interviewing = { ...app('a', 'interviewing'), appliedAt: '2026-11-02T00:00:00Z' };
    serve([interviewing]);
    api.updateApplication.mockResolvedValueOnce({
      ok: true,
      data: { ...interviewing, status: 'rejected' },
    });
    renderPage('/jobs/pipeline?app=a');

    const dialog = await screen.findByRole('dialog', { name: 'Role a' });
    fireEvent.change(dialog.querySelector('select')!, { target: { value: 'rejected' } });
    await waitFor(() =>
      expect(api.push).toHaveBeenCalledWith(
        'Moved Role a to Closed as rejected.',
        'info',
        expect.objectContaining({ label: 'Mark withdrawn' }),
      ),
    );
    const markWithdrawn = api.push.mock.calls.find(
      (call) => call[0] === 'Moved Role a to Closed as rejected.',
    )![2] as { onClick: () => void };

    // The role moves on (back to Interviewing) before the toast is clicked.
    api.updateApplication.mockResolvedValueOnce({ ok: true, data: interviewing });
    fireEvent.change(dialog.querySelector('select')!, { target: { value: 'interviewing' } });
    await waitFor(() =>
      expect(api.updateApplication).toHaveBeenLastCalledWith('a', {
        status: 'interviewing',
        expectedUpdatedAt: UPDATED_AT,
      }),
    );
    const calls = api.updateApplication.mock.calls.length;
    markWithdrawn.onClick();
    await waitFor(() =>
      expect(api.push).toHaveBeenCalledWith(
        'Role a has moved since, so it was not marked withdrawn.',
        'info',
      ),
    );
    expect(api.updateApplication.mock.calls.length).toBe(calls);
  });

  it('shows live AI Apply handoffs and clears the label after failure without a stage change', async () => {
    serve([app('a', 'saved')]);
    const run = { applicationId: 'a', runId: 'run-1' };
    api.getAIApplyOpenApplications.mockResolvedValue([{ ...run, status: 'queued' }]);
    renderPage();
    await screen.findByText('AI queued');
    const change = {
      applicationId: 'a',
      status: 'saved',
      source: 'ai-apply',
      updatedAt: '2026-11-02T00:00:00Z',
    };
    const updateRun = () =>
      act(() => {
        for (const [listener] of api.subscribeApplications.mock.calls) {
          listener({ kind: 'change', change });
        }
      });
    api.getAIApplyOpenApplications.mockResolvedValue([{ ...run, status: 'running' }]);
    updateRun();
    await screen.findByRole('link', { name: 'AI running' });
    api.getAIApplyOpenApplications.mockResolvedValue([{ ...run, status: 'needs_user' }]);
    updateRun();
    const handoff = await screen.findByRole('link', { name: 'AI needs you' });
    expect(handoff.getAttribute('href')).toBe('/jobs/apply/ai?run=run-1');
    api.getAIApplyOpenApplications.mockResolvedValue([]);
    updateRun();
    await screen.findByRole('button', { name: 'AI Apply to Role a' });
    expect(screen.queryByText('AI needs you')).toBeNull();
  });

  it('offers no Undo when the move canceled a queued AI Apply run, and says so', async () => {
    const applied = { ...app('a', 'applied'), appliedAt: '2026-11-02T00:00:00Z' };
    serve([applied]);
    api.getAIApplyOpenApplications.mockResolvedValue([{ applicationId: 'a', runId: 'run-1' }]);
    api.updateApplication.mockResolvedValue({
      ok: true,
      data: { ...applied, status: 'interviewing' },
    });
    renderPage();
    const card = await screen.findByRole('button', { name: /^Role a at Acme, Applied/ });
    await waitFor(() => expect(api.getAIApplyOpenApplications).toHaveBeenCalled());
    fireEvent.keyDown(card, { key: 'ArrowRight', shiftKey: true });
    await waitFor(() =>
      expect(api.push).toHaveBeenCalledWith(
        'Moved Role a to Interviewing. Its queued AI Apply run was canceled.',
        'info',
      ),
    );
  });

  it('does not let a refresh that started before a move put the card back', async () => {
    serve([app('a', 'interviewing')]);
    renderPage();
    await screen.findByRole('button', { name: /^Role a at Acme, Interviewing/ });

    let resolveStale: (value: unknown) => void = () => {};
    api.platformFetchResult.mockImplementationOnce(
      () => new Promise((done) => (resolveStale = done)),
    );
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('button', { name: /^Refresh applications/ }));
    await waitFor(() => expect(api.platformFetchResult).toHaveBeenCalledTimes(2));

    api.updateApplication.mockResolvedValue({ ok: true, data: app('a', 'offer') });
    serve([app('a', 'offer')]);
    fireEvent.keyDown(screen.getByRole('button', { name: /^Role a at Acme, Interviewing/ }), {
      key: 'ArrowRight',
      shiftKey: true,
    });
    await waitFor(() => expect(api.updateApplication).toHaveBeenCalledTimes(1));
    // The read that left before the move answers with the old stage: it is dropped.
    resolveStale({
      ok: true,
      status: 200,
      data: { applications: [app('a', 'interviewing')], total: 1, limit: 100, offset: 0 },
    });
    // A fresh read follows the move, and the card stays where it was moved.
    await waitFor(() => expect(api.platformFetchResult).toHaveBeenCalledTimes(3));
    expect(await screen.findByRole('button', { name: /^Role a at Acme, Offer/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Role a at Acme, Interviewing/ })).toBeNull();
  });

  it('keeps the tracker on screen while it refreshes', async () => {
    serve([app('a', 'saved')]);
    renderPage();
    await screen.findByRole('button', { name: /^Role a at Acme, Saved/ });
    let resolve: (value: unknown) => void = () => {};
    api.platformFetchResult.mockImplementationOnce(() => new Promise((done) => (resolve = done)));
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('button', { name: /^Refresh applications/ }));
    // No page-wide skeleton: the rows and the command row stay while the read runs.
    expect(screen.getByRole('button', { name: /^Role a at Acme, Saved/ })).toBeTruthy();
    expect(screen.queryByRole('status', { name: 'Loading applications' })).toBeNull();
    resolve({
      ok: true,
      status: 200,
      data: { applications: [app('a', 'applied')], total: 1, limit: 100, offset: 0 },
    });
    expect(await screen.findByRole('button', { name: /^Role a at Acme, Applied/ })).toBeTruthy();
  });

  it('puts a card back and says why when the move fails', async () => {
    serve([app('a', 'saved')]);
    api.updateApplication.mockResolvedValue({ ok: false, status: 500, error: 'Server error' });
    renderPage();

    fireEvent.keyDown(await screen.findByRole('button', { name: /^Role a at Acme, Saved/ }), {
      key: 'ArrowRight',
      shiftKey: true,
    });

    await waitFor(() => expect(api.push).toHaveBeenCalledWith('Server error', 'bad'));
    expect(screen.getByRole('button', { name: /^Role a at Acme, Saved/ })).toBeTruthy();
  });

  it('opens the detail from ?app= and changes the stage from it', async () => {
    serve([app('a', 'applied')]);
    api.updateApplication.mockResolvedValue({ ok: true, data: app('a', 'interviewing') });
    renderPage('/jobs/pipeline?app=a');

    const dialog = await screen.findByRole('dialog', { name: 'Role a' });
    fireEvent.change(dialog.querySelector('select')!, { target: { value: 'interviewing' } });

    await waitFor(() =>
      expect(api.updateApplication).toHaveBeenCalledWith('a', {
        status: 'interviewing',
        expectedUpdatedAt: UPDATED_AT,
      }),
    );
    // Re-renders must not leak copies of a section (two siblings once shared a key).
    await waitFor(() =>
      expect(within(dialog).getAllByRole('heading', { name: 'Messages' })).toHaveLength(1),
    );
  });

  it('gives every section of the detail sheet a tab, reminders and interview prep included', async () => {
    serve([app('a', 'applied')]);
    renderPage('/jobs/pipeline?app=a');

    const dialog = await screen.findByRole('dialog', { name: 'Role a' });
    const nav = within(dialog).getByRole('navigation', { name: 'Application sections' });
    expect(
      within(nav)
        .getAllByRole('button')
        .map((tab) => tab.textContent),
    ).toEqual([
      'Overview',
      'Notes',
      'Portal',
      'Messages',
      'Timeline',
      'Contacts',
      'Reminders',
      'Prep',
      'Credentials',
    ]);
    // Each tab lands on its section, which takes focus and lights the tab.
    for (const [label, name] of [
      ['Reminders', 'Reminders'],
      ['Prep', 'Interview prep'],
      ['Credentials', 'Credentials'],
    ] as const) {
      const tab = within(nav).getByRole('button', { name: label });
      fireEvent.click(tab);
      expect(tab.getAttribute('aria-current')).toBe('true');
      expect(document.activeElement).toBe(
        dialog.querySelector(`[data-application-section="${name}"]`),
      );
    }
  });

  it('copies an application link that opens inside Jobs', async () => {
    serve([app('a', 'applied')]);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderPage('/jobs/pipeline?app=a');
    const dialog = await screen.findByRole('dialog', { name: 'Role a' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'More actions' }));
    fireEvent.click(await screen.findByRole('button', { name: /Copy application link/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(new URL(writeText.mock.calls[0]![0] as string).pathname).toBe('/jobs/pipeline');
    expect(api.push).toHaveBeenCalledWith('Application link copied.', 'good');
  });

  it('fetches a linked application that is not on the loaded page', async () => {
    serve([app('a', 'applied')]);
    api.getApplication.mockResolvedValue(app('far', 'offer'));
    renderPage('/jobs/pipeline?app=far');

    expect(await screen.findByRole('dialog', { name: 'Role far' })).toBeTruthy();
    expect(api.getApplication).toHaveBeenCalledWith('far');
  });

  it('saves notes from an application link beyond the current page', async () => {
    serve([app('a', 'applied')]);
    const linked = app('far', 'offer');
    api.getApplication.mockResolvedValue(linked);
    api.updateApplication.mockResolvedValue({ ok: true, data: { ...linked, notes: 'Call Sam' } });
    renderPage('/jobs/pipeline?app=far');
    const dialog = await screen.findByRole('dialog', { name: 'Role far' });
    const notes = within(dialog).getByLabelText('Notes');
    fireEvent.change(notes, { target: { value: 'Call Sam' } });
    fireEvent.keyDown(notes, { key: 'Enter', ctrlKey: true });
    await waitFor(() =>
      expect(api.updateApplication).toHaveBeenCalledWith('far', {
        notes: 'Call Sam',
        expectedUpdatedAt: UPDATED_AT,
      }),
    );
    await waitFor(() => expect(api.push).toHaveBeenCalledWith('Notes saved.', 'good'));
  });

  it('only closes a linked application after the server confirms removal', async () => {
    serve([app('a', 'applied')]);
    api.getApplication.mockResolvedValue(app('far', 'offer'));
    api.deleteApplicationResult.mockResolvedValueOnce({
      ok: false,
      status: 409,
      error: 'Delivery pending',
    });
    renderPage('/jobs/pipeline?app=far');
    const dialog = await screen.findByRole('dialog', { name: 'Role far' });
    const remove = async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'More actions' }));
      fireEvent.click(await screen.findByRole('button', { name: /Remove from tracker/ }));
      fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    };
    await remove();
    await waitFor(() => expect(api.push).toHaveBeenCalledWith('Delivery pending', 'bad'));
    expect(api.deleteApplicationResult).toHaveBeenCalledWith('far');
    expect(screen.getByTestId('nav').textContent).toContain('app=far');
    await remove();
    await waitFor(() => expect(screen.getByTestId('nav').textContent).not.toContain('app=far'));
    expect(api.deleteApplicationResult).toHaveBeenCalledTimes(2);
  });

  it('adds an application from a pasted LinearBits job link', async () => {
    serve([app('a', 'saved')]);
    const jobId = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';
    api.createApplication.mockResolvedValue({ ok: true, data: app('new', 'saved') });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Add application' }));
    fireEvent.change(await screen.findByLabelText('Job link'), {
      target: { value: `${window.location.origin}/jobs/search?job=${jobId}` },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Add an application from a link' }));

    await waitFor(() =>
      expect(api.createApplication).toHaveBeenCalledWith(jobId, undefined, undefined),
    );
    expect(await screen.findByRole('button', { name: /^Role new at Acme, Saved/ })).toBeTruthy();
    expect(api.push).toHaveBeenCalledWith('Added to Saved.', 'good');
  });

  it('adds a LinearBits link straight to Applied, and says when a role is already tracked', async () => {
    serve([app('a', 'saved')]);
    const jobId = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';
    api.createApplication.mockResolvedValueOnce({ ok: true, data: app('new', 'applied') });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Add application' }));
    fireEvent.change(await screen.findByLabelText('Job link'), { target: { value: jobId } });
    fireEvent.click(screen.getByRole('radio', { name: 'Applied' }));
    fireEvent.submit(screen.getByRole('form', { name: 'Add an application from a link' }));
    await waitFor(() =>
      expect(api.createApplication).toHaveBeenCalledWith(jobId, 'applied', undefined),
    );
    await waitFor(() => expect(api.push).toHaveBeenCalledWith('Added to Applied.', 'good'));

    api.createApplication.mockResolvedValueOnce({
      ok: true,
      created: false,
      data: app('new', 'applied'),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add application' }));
    fireEvent.change(await screen.findByLabelText('Job link'), { target: { value: jobId } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add an application from a link' }));
    await waitFor(() =>
      expect(api.push).toHaveBeenCalledWith('Already in your pipeline: Applied.', 'info'),
    );
  });

  it('says a re-added role moved when the add took it to a later stage', async () => {
    const jobId = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';
    serve([{ ...app('a', 'saved'), jobId }]);
    api.createApplication.mockResolvedValueOnce({
      ok: true,
      created: false,
      data: { ...app('a', 'applied'), jobId },
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Add application' }));
    fireEvent.change(await screen.findByLabelText('Job link'), { target: { value: jobId } });
    fireEvent.click(screen.getByRole('radio', { name: 'Applied' }));
    fireEvent.submit(screen.getByRole('form', { name: 'Add an application from a link' }));
    await waitFor(() => expect(api.push).toHaveBeenCalledWith('Moved to Applied.', 'good'));
  });

  it('says what a pasted outside link still needs before it can be added', async () => {
    serve([app('a', 'saved')]);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Add application' }));
    fireEvent.change(await screen.findByLabelText('Job link'), {
      target: { value: 'https://boards.greenhouse.io/acme/jobs/1' },
    });
    const add = within(
      screen.getByRole('form', { name: 'Add an application from a link' }),
    ).getByRole('button', { name: 'Add application' });
    expect((add as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Add the role to continue.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'Engineer' } });
    expect(screen.queryByText(/to continue\./)).toBeNull();
  });

  it('says how many jobs a capped plan has left today', async () => {
    api.jobsLeft.mockReturnValue({ left: 3, limit: 20 });
    serve([app('a', 'saved')]);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Add application' }));
    expect(await screen.findByText(/3 of 20 jobs left today\./)).toBeTruthy();
    api.jobsLeft.mockReturnValue(null);
  });

  it('is read-only while an admin views the account', async () => {
    auth.impersonating = true;
    serve([app('a', 'saved')]);
    renderPage();

    await screen.findByRole('button', { name: /^Role a at Acme, Saved/ });
    expect(screen.queryByRole('button', { name: 'Add application' })).toBeNull();
  });

  it('steps back off the history entry a card it opened pushed', async () => {
    serve([app('a', 'saved')]);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /^Role a at Acme, Saved/ }));
    await screen.findByRole('dialog', { name: 'Role a' });
    expect(screen.getByTestId('nav').textContent).toBe('PUSH ?app=a');

    closeSheet('Role a');
    await waitFor(() => expect(screen.getByTestId('nav').textContent).toBe('POP'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('replaces the URL when closing a card that a link opened', async () => {
    serve([app('a', 'saved')]);
    renderPage('/jobs/pipeline?app=a');

    await screen.findByRole('dialog', { name: 'Role a' });
    closeSheet('Role a');
    await waitFor(() => expect(screen.getByTestId('nav').textContent).toBe('REPLACE'));
  });

  it('asks before closing a card with unsaved notes', async () => {
    serve([app('a', 'saved')]);
    const original = window.confirm;
    const confirm = vi.fn(() => false);
    window.confirm = confirm;
    renderPage('/jobs/pipeline?app=a');

    const dialog = await screen.findByRole('dialog', { name: 'Role a' });
    fireEvent.change(within(dialog).getByLabelText('Notes'), { target: { value: 'Call Sam' } });
    closeSheet('Role a');
    expect(confirm).toHaveBeenCalledWith('Your changes to this application have not been saved.');
    expect(screen.getByRole('dialog', { name: 'Role a' })).toBeTruthy();
    window.confirm = original;
  });

  it('guards a reload while notes are unsaved and saves them with Ctrl+Enter', async () => {
    serve([app('a', 'saved')]);
    api.updateApplication.mockResolvedValue({
      ok: true,
      data: { ...app('a', 'saved'), notes: 'Call Sam' },
    });
    renderPage('/jobs/pipeline?app=a');

    const dialog = await screen.findByRole('dialog', { name: 'Role a' });
    const notes = within(dialog).getByLabelText('Notes');
    fireEvent.change(notes, { target: { value: 'Call Sam' } });
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);

    fireEvent.keyDown(notes, { key: 'Enter', ctrlKey: true });
    await waitFor(() =>
      expect(api.updateApplication).toHaveBeenCalledWith('a', {
        notes: 'Call Sam',
        expectedUpdatedAt: UPDATED_AT,
      }),
    );
    await waitFor(() => expect(api.push).toHaveBeenCalledWith('Notes saved.', 'good'));
    const after = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });

  it('asks before notes typed earlier overwrite notes the Companion saved meanwhile', async () => {
    const companionAt = '2026-11-05T00:00:00Z';
    let stored: Application = app('a', 'saved');
    let version = 0;
    // Like the server: a save over an older version is refused with the current row.
    api.updateApplication.mockImplementation(
      async (_id: string, { expectedUpdatedAt, ...change }: Record<string, unknown>) => {
        if (expectedUpdatedAt && expectedUpdatedAt !== stored.updatedAt) {
          return { ok: false, status: 409, error: 'conflict', conflict: stored };
        }
        version += 1;
        stored = { ...stored, ...change, updatedAt: `2026-11-06T00:00:0${version}Z` };
        return { ok: true, data: stored };
      },
    );
    serve([stored]);
    renderPage('/jobs/pipeline?app=a');

    const dialog = await screen.findByRole('dialog', { name: 'Role a' });
    const notes = within(dialog).getByLabelText<HTMLTextAreaElement>('Notes');
    fireEvent.change(notes, { target: { value: 'Call Sam' } });
    // The Companion saves notes; a stage change then merges them into this row.
    stored = { ...stored, notes: 'From the Companion', updatedAt: companionAt };
    fireEvent.change(within(dialog).getByLabelText('Stage'), { target: { value: 'applied' } });
    await waitFor(() => expect(stored.status).toBe('applied'));
    expect(notes.value).toBe('Call Sam');

    fireEvent.keyDown(notes, { key: 'Enter', ctrlKey: true });

    const prompt = await screen.findByRole('dialog', {
      name: 'This application changed somewhere else',
    });
    expect(within(prompt).getByText('From the Companion')).toBeTruthy();
    expect(within(prompt).getByText('Call Sam')).toBeTruthy();
    expect(api.updateApplication).toHaveBeenLastCalledWith('a', {
      notes: 'Call Sam',
      expectedUpdatedAt: UPDATED_AT,
    });
    expect(stored.notes).toBe('From the Companion');
  });

  it('keeps edits typed after submitting notes if that save fails', async () => {
    serve([app('a', 'saved')]);
    let finishSave!: (value: unknown) => void;
    api.updateApplication.mockReturnValueOnce(
      new Promise((resolve) => {
        finishSave = resolve;
      }),
    );
    renderPage('/jobs/pipeline?app=a');

    const dialog = await screen.findByRole('dialog', { name: 'Role a' });
    const notes = within(dialog).getByLabelText<HTMLTextAreaElement>('Notes');
    fireEvent.change(notes, { target: { value: 'Call Sam' } });
    fireEvent.keyDown(notes, { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(api.updateApplication).toHaveBeenCalledTimes(1));
    fireEvent.change(notes, { target: { value: 'Call Sam and send the portfolio' } });
    finishSave({ ok: false, status: 503, error: 'Could not save notes' });

    await waitFor(() => expect(api.push).toHaveBeenCalledWith('Could not save notes', 'bad'));
    expect(notes.value).toBe('Call Sam and send the portfolio');
  });

  it('reads saved notes: links become rows, facts move to the overview, Edit shows the raw text', async () => {
    const notes = [
      'Original LinkedIn post: https://www.linkedin.com/jobs/view/4489121826/',
      'Applied through LinkedIn Easy Apply using Resume_v3.pdf',
    ].join('\n');
    serve([{ ...app('a', 'applied'), notes }]);
    renderPage('/jobs/pipeline?app=a');

    const dialog = await screen.findByRole('dialog', { name: 'Role a' });
    const link = within(dialog).getByRole('link', { name: /^Original LinkedIn post/ });
    expect(link.getAttribute('href')).toBe('https://www.linkedin.com/jobs/view/4489121826/');
    const glance = within(dialog).getByRole('list', { name: 'At a glance' });
    expect(within(glance).getByText('LinkedIn Easy Apply')).toBeTruthy();
    expect(within(dialog).queryByText(/linkedin\.com\/jobs\/view\/4489121826\/$/)).toBeNull();
    expect(within(dialog).queryByLabelText('Notes')).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit' }));
    expect((within(dialog).getByLabelText('Notes') as HTMLTextAreaElement).value).toBe(notes);
  });

  it.each(['table', 'board'] as const)(
    'says once in the %s that the filter matches nothing, and clears it',
    async (pipelineView) => {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify({ pipelineView }));
      serve([app('a', 'saved')]);
      renderPage();

      await screen.findByRole('button', { name: /^Role a at Acme, Saved/ });
      const headers = screen.queryAllByRole('columnheader').length;
      expect(headers > 0).toBe(pipelineView === 'table');
      fireEvent.change(screen.getByRole('searchbox', { name: 'Filter applications' }), {
        target: { value: 'zebra' },
      });
      expect(screen.getAllByText('No applications match “zebra”')).toHaveLength(1);
      expect(screen.queryByText('Nothing here yet')).toBeNull();
      expect(screen.queryAllByRole('columnheader')).toHaveLength(headers);
      if (pipelineView === 'table') {
        const cell = screen.getByText('No applications match “zebra”').closest('td');
        expect(cell?.colSpan).toBe(headers);
      }

      fireEvent.click(screen.getByRole('button', { name: 'Clear search and filters' }));
      expect(screen.getByRole('button', { name: /^Role a at Acme, Saved/ })).toBeTruthy();
    },
  );

  it('clears the load warning once a retried “Load more” succeeds', async () => {
    api.platformFetchResult
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { applications: [app('a', 'saved')], total: 2, limit: 100, offset: 0 },
      })
      .mockResolvedValueOnce({ ok: false, status: 500, error: 'Server error' })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { applications: [app('b', 'applied')], total: 2, limit: 100, offset: 1 },
      });
    renderPage();

    expect(await screen.findByText('Some applications did not load. The ones shown are safe.'));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('button', { name: /^Role b at Acme, Applied/ })).toBeTruthy();
    expect(
      screen.queryByText('Some applications did not load. The ones shown are safe.'),
    ).toBeNull();
  });

  it('loads the next page on its own and offers a full refresh when changed pages leave a gap', async () => {
    api.platformFetchResult
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { applications: [app('a', 'saved')], total: 2, limit: 100, offset: 0 },
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { applications: [app('a', 'saved')], total: 2, limit: 100, offset: 1 },
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: {
          applications: [app('a', 'saved'), app('b', 'saved')],
          total: 2,
          limit: 100,
          offset: 0,
        },
      });
    renderPage();
    // The table pages through every role, so it reads the next page itself; no load button.
    expect(await screen.findByText('Tracker data changed while this list loaded.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load more applications' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh tracker' }));
    expect(await screen.findByRole('button', { name: /^Role b at Acme, Saved/ })).toBeTruthy();
  });

  it('keeps refresh and the pipeline rules in the More menu, not on the filter row', async () => {
    serve([app('a', 'saved')]);
    renderPage();
    await screen.findByRole('button', { name: /^Role a at Acme, Saved/ });
    expect(screen.queryByRole('button', { name: 'Refresh applications' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Rules' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    const menu = await screen.findByRole('dialog', { name: 'More' });
    expect(within(menu).getByRole('button', { name: /^Refresh applications/ })).toBeTruthy();
    fireEvent.click(within(menu).getByRole('button', { name: /^Pipeline rules/ }));
    expect(await screen.findByRole('dialog', { name: 'Pipeline rules' })).toBeTruthy();
  });

  it('opens the follow-up queue even without regular applications and follows URL changes', async () => {
    serve([]);
    renderPage('/jobs/pipeline?source=aiapply');
    fireEvent.click(await screen.findByRole('button', { name: 'More' }));
    const menu = await screen.findByRole('dialog', { name: 'More' });
    fireEvent.click(within(menu).getByText('Follow-up queue'));
    await screen.findByRole('dialog', { name: 'Follow-up queue' });
    expect(screen.getByTestId('nav').textContent).toContain('followups=1');
    closeSheet('Follow-up queue');
    expect(screen.getByTestId('nav').textContent).toBe('REPLACE ?source=aiapply');
    expect(screen.queryByRole('dialog', { name: 'Follow-up queue' })).toBeNull();
  });

  it('explains an empty pipeline and points to search', async () => {
    serve([]);
    renderPage();

    expect(await screen.findByText('Track your first application')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'Find jobs' }).length).toBeGreaterThan(0);
  });

  it('queues a saved application with AI Apply from ApplicationDetail and links to Mission Control', async () => {
    serve([app('a', 'saved')]);
    api.queueAIApply.mockResolvedValueOnce({
      queued: [
        {
          id: 'run-1',
          userId: 'u1',
          applicationId: 'a',
          jobId: 'job-a',
          jobTitle: 'Role a',
          jobCompany: 'Acme',
          resumeId: null,
          mode: 'browser_extension',
          status: 'queued',
          attempt: 1,
          blockerType: null,
          blockerMessage: null,
          blockerContext: {},
          screenshotUrl: null,
          lastStep: null,
          lastError: null,
          errorCode: null,
          applyUrl: 'https://acme.example/apply',
          mailMessageId: null,
          creditCharged: false,
          queuedAt: '2026-11-12T00:00:00Z',
          startedAt: null,
          finishedAt: null,
          updatedAt: '2026-11-12T00:00:00Z',
          steps: [],
        },
      ],
      skipped: [],
    });

    renderPage('/jobs/pipeline?app=a');
    const more = await screen.findByRole('button', { name: 'More' });
    fireEvent.click(more);
    const menu = await screen.findByRole('dialog', { name: 'More' });
    expect(
      within(menu)
        .getByRole('link', { name: /Open AI Apply/ })
        .getAttribute('href'),
    ).toBe('/jobs/apply/ai');
    fireEvent.click(more);

    const dialog = await screen.findByRole('dialog', { name: 'Role a' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'AI Apply' }));

    await waitFor(() => {
      expect(api.queueAIApply).toHaveBeenCalledWith({ applicationIds: ['a'], origin: 'manual' });
    });
    expect(await within(dialog).findByRole('link', { name: 'Open AI Apply' })).toBeTruthy();
  });
  it('keeps an AI Apply result on the role that queued it after stepping to the next', async () => {
    serve([
      { ...app('a', 'saved'), updatedAt: daysAgo(1) },
      { ...app('b', 'saved'), updatedAt: daysAgo(2) },
    ]);
    let finish: (value: unknown) => void = () => undefined;
    api.queueAIApply.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /^Role a at Acme/ }));
    const first = await screen.findByRole('dialog', { name: 'Role a' });
    fireEvent.click(within(first).getByRole('button', { name: 'AI Apply' }));
    await waitFor(() => expect(api.queueAIApply).toHaveBeenCalledTimes(1));
    fireEvent.click(within(first).getByRole('button', { name: 'Next application' }));
    const second = await screen.findByRole('dialog', { name: 'Role b' });

    finish({
      queued: [{ id: 'run-a', applicationId: 'a', channel: 'email', status: 'queued' }],
      skipped: [],
    });
    await waitFor(() => expect(api.queueAIApply).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(within(second).queryByRole('link', { name: 'Open AI Apply' })).toBeNull();
    expect(
      (within(second).getByRole('button', { name: 'AI Apply' }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('drafts a stage-aware message from ApplicationDetail', async () => {
    serve([app('a', 'offer')]);
    renderPage('/jobs/pipeline?app=a');

    const detail = await screen.findByRole('dialog', { name: 'Role a' });
    fireEvent.click(within(detail).getByRole('button', { name: 'Draft a message' }));
    const composer = await screen.findByRole('dialog', { name: 'Draft a message' });
    const list = within(composer).getByRole('list', { name: 'Templates' });
    expect(within(list).getByRole('button', { name: /^Asking for more base pay/ })).toBeTruthy();
    fireEvent.click(within(list).getByRole('button', { name: /^Thanking them and asking/ }));
    const field = (label: string) =>
      (within(composer).getByLabelText(label) as HTMLInputElement).value;
    expect(field('Subject')).toBe('Re: Role a offer');
    expect(field('Draft')).toContain('Acme');
  });

  it('filters to applied roles quiet for a week, skipping ones with an interview booked', async () => {
    serve([
      { ...app('quiet', 'applied'), appliedAt: daysAgo(10), updatedAt: daysAgo(10) },
      { ...app('fresh', 'applied'), appliedAt: daysAgo(1), updatedAt: daysAgo(1) },
      { ...app('booked', 'applied'), appliedAt: daysAgo(10), updatedAt: daysAgo(10) },
    ]);
    api.listInterviewEvents.mockResolvedValueOnce([scheduled('booked', 2)]);
    renderPage();

    expect(await screen.findByRole('button', { name: /^Role booked at Acme/ })).toBeTruthy();
    await screen.findByRole('button', { name: /^Signals, 1 need attention/ });
    const menu = await openSignals();
    const chip = within(menu).getByRole('button', { name: /^Needs follow-up.*\b1 roles$/ });
    expect(api.listInterviewEvents).toHaveBeenCalledWith(true);
    fireEvent.click(chip);

    expect(
      screen.getByRole('button', { name: 'Signals: showing needs follow-up' }).textContent,
    ).toContain('Needs follow-up');
    expect(screen.getByRole('button', { name: /^Role quiet at Acme/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Role fresh at Acme/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Role booked at Acme/ })).toBeNull();
    expect(screen.getByText('1 matching role')).toBeTruthy();
  });

  it('shows response and interview rates for sent applications', async () => {
    serve([
      { ...app('a', 'applied'), appliedAt: daysAgo(9), updatedAt: daysAgo(9) },
      { ...app('b', 'interviewing'), appliedAt: daysAgo(9), updatedAt: daysAgo(5) },
      app('c', 'saved'),
    ]);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /^Tracker insights: 50%/ }));
    const strip = await screen.findByRole('region', { name: 'Tracker stats' });
    const responseTerm = within(strip).getByText('Response rate');
    expect(responseTerm.parentElement?.parentElement?.tagName).toBe('DL');
    expect(responseTerm.nextElementSibling?.textContent).toBe('50%');
    expect(responseTerm.nextElementSibling?.querySelector('svg')?.getAttribute('aria-hidden')).toBe(
      'true',
    );
    expect(within(strip).getByText('Interview rate').nextElementSibling?.textContent).toBe('50%');
    expect(within(strip).getByText('Median first reply').nextElementSibling?.textContent).toBe(
      '4d',
    );
    const activeStages = ['Saved', 'Applied', 'Interviewing'];
    const chart = within(strip).getByTitle('Application pipeline stages').parentElement;
    const fills = Array.from(chart?.querySelectorAll('rect') ?? [], (segment) =>
      segment.getAttribute('fill'),
    );
    const legendColors = activeStages.map(
      (stage) =>
        within(strip).getByText(stage).querySelector<HTMLSpanElement>('.jobs-dot')?.style
          .backgroundColor,
    );
    expect(fills).toEqual(legendColors);
    expect(new Set(fills).size).toBe(activeStages.length);
  });

  it('exports the rows on screen as a CSV file', async () => {
    serve([app('a', 'saved')]);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'More' }));
    fireEvent.click(await screen.findByRole('button', { name: /^CSV of this view/ }));
    expect(api.triggerDownload).toHaveBeenCalledWith(
      expect.any(Blob),
      expect.stringMatching(/^linearbits-applications-\d{4}-\d{2}-\d{2}\.csv$/),
    );
  });

  it('exports one stage’s roles from the account, and everything for Closed', async () => {
    serve([app('a', 'applied'), app('b', 'rejected')]);
    renderPage('/jobs/pipeline?stage=applied');
    fireEvent.click(await screen.findByRole('button', { name: 'More' }));
    const menu = await screen.findByRole('dialog', { name: 'More' });
    const csv = within(menu).getByRole('link', { name: /All applications · CSV/ });
    expect(csv.getAttribute('href')).toBe(
      apiUrl('/api/jobs/applications/export?format=csv&status=applied'),
    );
    expect(csv.textContent).toContain('Every applied role on your account');
    // The JSON export takes the same filter, so a "backup" never hides that it holds one stage.
    const json = within(menu).getByRole('link', { name: /All applications · JSON/ });
    expect(json.getAttribute('href')).toBe(
      apiUrl('/api/jobs/applications/export?format=json&status=applied'),
    );
    expect(json.textContent).toContain('Every applied role on your account');
    cleanup();

    // Closed is rejected + withdrawn; the endpoint takes one status and 400s on "closed".
    renderPage('/jobs/pipeline?stage=closed');
    fireEvent.click(await screen.findByRole('button', { name: 'More' }));
    const closed = await screen.findByRole('dialog', { name: 'More' });
    expect(
      within(closed)
        .getByRole('link', { name: /All applications · JSON/ })
        .getAttribute('href'),
    ).toBe(apiUrl('/api/jobs/applications/export?format=json'));
  });

  it('swaps a stage filter for a signal, so the list matches the signal’s count', async () => {
    serve([
      { ...app('quiet', 'applied'), appliedAt: daysAgo(10), updatedAt: daysAgo(10) },
      app('kept', 'saved'),
    ]);
    renderPage('/jobs/pipeline?stage=saved');
    expect(await screen.findByRole('button', { name: /^Role kept at Acme/ })).toBeTruthy();
    const menu = await openSignals();
    fireEvent.click(within(menu).getByRole('button', { name: /^Needs follow-up/ }));

    expect(screen.getByRole('button', { name: /^Role quiet at Acme/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Role kept at Acme/ })).toBeNull();
    expect(screen.getByTestId('nav').textContent).not.toContain('stage=');
    // The Stage pill is back to its plain label: no stage is picked.
    expect(screen.getByRole('button', { name: 'Stage filter' })).toBeTruthy();
  });

  it('keeps a signal in charge when Back restores the stage filter it replaced', async () => {
    serve([
      { ...app('quiet', 'applied'), appliedAt: daysAgo(10), updatedAt: daysAgo(10) },
      app('kept', 'saved'),
    ]);
    function Back() {
      const navigate = useNavigate();
      return (
        <button tabIndex={0} type="button" onClick={() => void navigate(-1)}>
          History back
        </button>
      );
    }
    render(
      <MemoryRouter initialEntries={['/jobs/pipeline?stage=saved']}>
        <ApplicationsPage />
        <NavProbe />
        <Back />
      </MemoryRouter>,
    );
    // The card pushes an entry; picking a signal replaces it without the stage.
    fireEvent.click(await screen.findByRole('button', { name: /^Role kept at Acme/ }));
    await screen.findByRole('dialog', { name: 'Role kept' });
    const menu = await openSignals();
    fireEvent.click(within(menu).getByRole('button', { name: /^Needs follow-up/ }));
    fireEvent.click(screen.getByRole('button', { name: 'History back' }));
    await waitFor(() => expect(screen.getByTestId('nav').textContent).toBe('POP ?stage=saved'));

    // Still the signal's rows, not Saved ∩ follow-up (empty).
    expect(screen.getByRole('button', { name: /^Role quiet at Acme/ })).toBeTruthy();
    expect(screen.queryByText('No applications need a follow-up')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Stage filter' }));
    const stages = screen.getByRole('group', { name: 'Filter by stage' });
    const saved = within(stages).getByRole('button', { name: /Saved/ });
    expect(saved.getAttribute('aria-pressed')).toBe('false');

    // Picking Saved shows Saved rather than toggling a filter it never showed off.
    fireEvent.click(saved);
    expect(await screen.findByRole('button', { name: /^Role kept at Acme/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Role quiet at Acme/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Stage filter: Saved/ })).toBeTruthy();
  });

  it('counts and moves only the selected rows still on screen', async () => {
    serve([
      { ...app('a', 'saved'), jobTitle: 'Backend' },
      { ...app('b', 'saved'), jobTitle: 'Frontend' },
    ]);
    api.updateApplication.mockResolvedValue({
      ok: true,
      data: { ...app('a', 'applied'), jobTitle: 'Backend' },
    });
    renderPage();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Backend at Acme' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Frontend at Acme' }));
    expect(screen.getByText('2 selected')).toBeTruthy();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Filter applications' }), {
      target: { value: 'backend' },
    });
    expect(screen.getByText('1 selected')).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Bulk move selected applications' }), {
      target: { value: 'applied' },
    });
    await waitFor(() => expect(api.updateApplication).toHaveBeenCalledTimes(1));
    expect(api.updateApplication).toHaveBeenCalledWith('a', {
      status: 'applied',
      expectedUpdatedAt: UPDATED_AT,
    });
  });

  it('filters by stage from one Stage pill that lists every stage and clears in place', async () => {
    serve([app('a', 'saved'), app('b', 'applied')]);
    renderPage('/jobs/pipeline?stage=applied');
    await screen.findByRole('button', { name: /^Role b at Acme/ });
    expect(screen.queryByRole('button', { name: /^Role a at Acme/ })).toBeNull();

    // The picked stage shows on the pill with its count, and every stage is one click away.
    fireEvent.click(screen.getByRole('button', { name: 'Stage filter: Applied · 1' }));
    const stages = screen.getByRole('group', { name: 'Filter by stage' });
    expect(within(stages).getAllByRole('button')).toHaveLength(6);
    expect(
      within(stages)
        .getByRole('button', { name: /Applied/ })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    fireEvent.click(within(stages).getByRole('button', { name: /Saved/ }));
    expect(await screen.findByRole('button', { name: /^Role a at Acme/ })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Filter by stage' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Clear stage filter' }));
    expect(await screen.findByRole('button', { name: /^Role b at Acme/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stage filter' })).toBeTruthy();
  });

  it('focuses the filter on "/" and walks the rows with j and k', async () => {
    serve([
      { ...app('a', 'saved'), updatedAt: daysAgo(1) },
      { ...app('b', 'saved'), updatedAt: daysAgo(2) },
    ]);
    renderPage();
    const first = await screen.findByRole('button', { name: /^Role a at Acme/ });
    const second = screen.getByRole('button', { name: /^Role b at Acme/ });

    const filter = screen.getByRole('searchbox', { name: 'Filter applications' });
    fireEvent.keyDown(document.body, { key: '/' });
    expect(document.activeElement).toBe(filter);
    fireEvent.keyDown(filter, { key: 'j' });
    expect(document.activeElement).toBe(filter);

    filter.blur();
    fireEvent.keyDown(document.body, { key: 'j' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: 'j' });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: 'k' });
    expect(document.activeElement).toBe(first);
  });

  it('leaves j, k and / to an open pill popover', async () => {
    serve([app('a', 'saved'), app('b', 'saved')]);
    renderPage();
    await screen.findByRole('button', { name: /^Role a at Acme/ });
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    const menu = await screen.findByRole('dialog', { name: 'More' });
    const item = within(menu).getByRole('button', { name: /^CSV of this view/ });
    item.focus();

    fireEvent.keyDown(item, { key: 'j' });
    fireEvent.keyDown(item, { key: '/' });
    expect(document.activeElement).toBe(item);
    expect(screen.getByRole('dialog', { name: 'More' })).toBeTruthy();
  });

  it('leaves j, k and / to an open alert dialog', async () => {
    serve([app('a', 'saved')]);
    renderPage();
    await screen.findByRole('button', { name: /^Role a at Acme/ });
    const question = document.createElement('div');
    question.setAttribute('role', 'alertdialog');
    question.setAttribute('aria-modal', 'true');
    document.body.append(question);
    const before = document.activeElement;
    fireEvent.keyDown(document.body, { key: 'j' });
    fireEvent.keyDown(document.body, { key: '/' });
    expect(document.activeElement).toBe(before);

    question.remove();
    fireEvent.keyDown(document.body, { key: '/' });
    expect(document.activeElement).toBe(
      screen.getByRole('searchbox', { name: 'Filter applications' }),
    );
  });

  it('steps to the next card from the detail and still closes back off one entry', async () => {
    serve([
      { ...app('a', 'saved'), updatedAt: daysAgo(1) },
      { ...app('b', 'saved'), updatedAt: daysAgo(2) },
    ]);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /^Role a at Acme/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Role a' });
    expect(within(dialog).getByText('1 / 2')).toBeTruthy();
    expect(
      (within(dialog).getByRole('button', { name: 'Previous application' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next application' }));

    expect(await screen.findByRole('dialog', { name: 'Role b' })).toBeTruthy();
    expect(screen.getByTestId('nav').textContent).toBe('REPLACE ?app=b');
    fireEvent.keyDown(document.body, { key: 'k' });
    expect(await screen.findByRole('dialog', { name: 'Role a' })).toBeTruthy();

    closeSheet('Role a');
    await waitFor(() => expect(screen.getByTestId('nav').textContent).toBe('POP'));
  });

  it('keeps prev/next on the order it opened with after editing the open card', async () => {
    serve([
      { ...app('a', 'saved'), updatedAt: daysAgo(1) },
      { ...app('b', 'saved'), updatedAt: daysAgo(2) },
      { ...app('c', 'saved'), updatedAt: daysAgo(3) },
    ]);
    api.updateApplication.mockResolvedValue({
      ok: true,
      data: { ...app('b', 'applied'), updatedAt: new Date().toISOString() },
    });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /^Role b at Acme/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Role b' });
    expect(within(dialog).getByText('2 / 3')).toBeTruthy();

    // Moving the stage bumps updatedAt, which re-sorts b to the top of the list.
    fireEvent.change(within(dialog).getByLabelText('Stage'), { target: { value: 'applied' } });
    await waitFor(() => expect(api.updateApplication).toHaveBeenCalled());
    expect(within(dialog).getByText('2 / 3')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next application' }));
    expect(await screen.findByRole('dialog', { name: 'Role c' })).toBeTruthy();
  });

  it('shows a booked interview on the card and puts it on a calendar from the detail', async () => {
    serve([{ ...app('a', 'applied'), appliedAt: daysAgo(3), updatedAt: daysAgo(3) }]);
    const interview = scheduled('a', 2);
    api.listInterviewEvents.mockResolvedValueOnce([interview]);
    renderPage('/jobs/pipeline?app=a');

    const dialog = await screen.findByRole('dialog', { name: 'Role a' });
    fireEvent.click(
      await within(dialog).findByRole('button', { name: 'Add to calendar: Phone screen' }),
    );
    expect(api.triggerDownload).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'text/calendar;charset=utf-8' }),
      'phone-screen.ics',
    );
    expect(api.push).toHaveBeenCalledWith('Calendar file downloaded.', 'good');
    expect(screen.getAllByText(`Interview ${interviewWhen(interview.startsAt)}`)).toHaveLength(1);
    const glance = within(dialog).getByRole('list', { name: 'At a glance' });
    expect(within(glance).getByText(interviewWhen(interview.startsAt))).toBeTruthy();
  });

  it('leaves the AI Apply button off recruiter leads without a posting or link', async () => {
    serve([{ ...app('a', 'saved'), jobId: '', leadSource: 'recruiter_inbound' }]);
    renderPage();
    await screen.findByText('Role a');
    expect(screen.queryByRole('button', { name: 'AI Apply to Role a' })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Board' }));
    await screen.findByRole('region', { name: 'Saved' });
    expect(screen.queryByRole('button', { name: 'AI Apply to Role a' })).toBeNull();
    fireEvent.click(screen.getByText('Role a'));
    const detail = await screen.findByRole('dialog');
    expect(within(detail).queryByRole('button', { name: /AI Apply/ })).toBeNull();
  });

  it('queues a saved application in 1 click directly from a Pipeline board card', async () => {
    serve([app('a', 'saved')]);
    api.queueAIApply.mockResolvedValueOnce({
      queued: [
        {
          id: 'run-card-1',
          userId: 'u1',
          applicationId: 'a',
          jobId: 'job-a',
          jobTitle: 'Role a',
          jobCompany: 'Acme',
          resumeId: null,
          mode: 'browser_extension',
          status: 'queued',
          attempt: 1,
          blockerType: null,
          blockerMessage: null,
          blockerContext: {},
          screenshotUrl: null,
          lastStep: null,
          lastError: null,
          errorCode: null,
          applyUrl: 'https://acme.example/apply',
          mailMessageId: null,
          creditCharged: false,
          queuedAt: '2026-11-12T00:00:00Z',
          startedAt: null,
          finishedAt: null,
          updatedAt: '2026-11-12T00:00:00Z',
          steps: [],
        },
      ],
      skipped: [],
    });

    renderPage();
    api.getAIApplyOpenApplications.mockResolvedValue([{ applicationId: 'a', runId: 'run-card-1' }]);
    const quickBtn = await screen.findByRole('button', { name: 'AI Apply to Role a' });
    fireEvent.click(quickBtn);

    await waitFor(() => {
      expect(api.queueAIApply).toHaveBeenCalledWith({ applicationIds: ['a'], origin: 'manual' });
    });
    expect(await screen.findByText('AI queued')).toBeTruthy();
  });
  it('snoozes a card off the board without touching its stage, and wakes it from Signals', async () => {
    serve([app('a', 'saved'), app('b', 'applied')]);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'More actions: Role a, Acme' }));
    const menu = await screen.findByRole('dialog', { name: 'More actions: Role a, Acme' });
    fireEvent.click(within(menu).getByRole('button', { name: 'Snooze 1 week' }));

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /^Role a at Acme/ })).toBeNull(),
    );
    expect(screen.getByRole('button', { name: /^Role b at Acme/ })).toBeTruthy();
    expect(api.updateApplication).not.toHaveBeenCalled();
    const until = Date.parse(storedSnoozes().a ?? '');
    expect(until - Date.now()).toBeGreaterThan(6.9 * DAY_MS);
    expect(until - Date.now()).toBeLessThanOrEqual(7 * DAY_MS);
    expect(api.push).toHaveBeenCalledWith(
      expect.stringMatching(/^Snoozed “Role a” until /),
      'info',
      expect.objectContaining({ label: 'Undo' }),
    );
    expect(screen.getByText(/1 snoozed/)).toBeTruthy();

    const signals = await openSignals();
    expect(within(signals).getByText('Snoozed (1)')).toBeTruthy();
    fireEvent.click(within(signals).getByRole('button', { name: 'Wake Role a now' }));
    expect(await screen.findByRole('button', { name: /^Role a at Acme, Saved/ })).toBeTruthy();
    expect(storedSnoozes()).toEqual({});
  });

  it('snoozes from a board card too, and brings a role back on its own once the time passes', async () => {
    const realNow = Date.now();
    window.localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({
        pipelineView: 'board',
        snoozedApplications: {
          a: new Date(realNow + 60 * 60 * 1000).toISOString(),
          gone: new Date(realNow - 1000).toISOString(),
        },
      }),
    );
    serve([app('a', 'saved'), app('b', 'saved')]);
    renderPage();

    expect(await screen.findByRole('button', { name: /^Role b at Acme/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Role a at Acme/ })).toBeNull();
    // A wake time already past is dropped from storage.
    await waitFor(() => expect(Object.keys(storedSnoozes())).toEqual(['a']));
    // The board's column counts leave the snoozed card out.
    const saved = screen.getByRole('region', { name: 'Saved' });
    expect(within(saved).getByTitle('1 in this stage')).toBeTruthy();

    const clock = vi.spyOn(Date, 'now').mockReturnValue(realNow + 2 * 60 * 60 * 1000);
    try {
      act(() => {
        window.dispatchEvent(new Event('focus'));
      });
      expect(await screen.findByRole('button', { name: /^Role a at Acme/ })).toBeTruthy();
    } finally {
      clock.mockRestore();
    }

    fireEvent.click(screen.getByRole('button', { name: 'More actions: Role b, Acme' }));
    const menu = await screen.findByRole('dialog', { name: 'More actions: Role b, Acme' });
    fireEvent.click(within(menu).getByRole('button', { name: 'Snooze 3 days' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /^Role b at Acme/ })).toBeNull(),
    );
    expect(api.updateApplication).not.toHaveBeenCalled();
  });

  it('says so when every application is snoozed, and wakes them all', async () => {
    window.localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({
        snoozedApplications: { a: new Date(Date.now() + 3 * DAY_MS).toISOString() },
      }),
    );
    serve([app('a', 'saved')]);
    renderPage();

    expect(await screen.findByText('Every application is snoozed')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Wake all now' }));
    expect(await screen.findByRole('button', { name: /^Role a at Acme, Saved/ })).toBeTruthy();
  });

  it('imports roles from a pasted CSV one at a time and reports what was skipped', async () => {
    const rows = [app('a', 'saved')];
    const putBodies: string[] = [];
    api.platformFetchResult.mockImplementation(
      async (path: string, init?: { method?: string; body?: string }) => {
        if (path.includes('/by-url')) {
          putBodies.push(init?.body ?? '');
          const body = JSON.parse(init?.body ?? '{}') as { title: string; status: string };
          return {
            ok: true,
            status: 200,
            data: {
              application: {
                ...app(`new-${putBodies.length}`, body.status as Application['status']),
                jobTitle: body.title,
              },
              created: true,
            },
          };
        }
        return {
          ok: true,
          status: 200,
          data: { applications: rows, total: rows.length, limit: 100, offset: 0 },
        };
      },
    );
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'More' }));
    const more = await screen.findByRole('dialog', { name: 'More' });
    fireEvent.click(within(more).getByRole('button', { name: /Import from CSV/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Import from CSV' });
    fireEvent.change(within(dialog).getByLabelText('CSV text'), {
      target: {
        value:
          'Job Title,Company,LINK,Stage\r\n' +
          '"Engineer, Platform",Acme,https://acme.example/jobs/1,Applied\r\n' +
          'Designer,Beta,,Saved\r\n' +
          'Analyst,Gamma,https://gamma.example/jobs/9,\r\n',
      },
    });

    expect(within(dialog).getByText('2 ready · 1 skipped')).toBeTruthy();
    expect(within(dialog).getByText(/Skipped: No link/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 2 applications' }));

    expect(await within(dialog).findByText('Imported 2 · Skipped 1')).toBeTruthy();
    expect(putBodies.map((body) => JSON.parse(body) as Record<string, string>)).toEqual([
      expect.objectContaining({
        url: 'https://acme.example/jobs/1',
        title: 'Engineer, Platform',
        company: 'Acme',
        status: 'applied',
      }),
      expect.objectContaining({ title: 'Analyst', company: 'Gamma', status: 'saved' }),
    ]);
    expect(api.updateApplication).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(api.push).toHaveBeenCalledWith('Imported 2 roles, skipped 1.', 'good');
    expect(await screen.findByRole('button', { name: /^Engineer, Platform at Acme/ })).toBeTruthy();
  });

  it('offers no bulk Undo when the move dates roles as applied', async () => {
    serve([app('a', 'saved'), app('b', 'saved')]);
    api.updateApplication.mockImplementation(async (id: string) => ({
      ok: true,
      data: app(id, 'applied'),
    }));
    renderPage();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Role a at Acme' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Role b at Acme' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Bulk move selected applications' }), {
      target: { value: 'applied' },
    });
    await waitFor(() =>
      expect(api.push).toHaveBeenCalledWith('Moved 2 roles to Applied.', 'good', undefined),
    );
  });

  it('asks before closing several roles at once, then reports the bulk move once', async () => {
    serve([app('a', 'applied'), app('b', 'applied')]);
    api.updateApplication.mockImplementation(async (id: string) => ({
      ok: true,
      data: app(id, 'rejected'),
    }));
    const original = window.confirm;
    const confirm = vi.fn(() => false);
    window.confirm = confirm;
    try {
      renderPage();
      fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Role a at Acme' }));
      fireEvent.click(screen.getByRole('checkbox', { name: 'Select Role b at Acme' }));
      const bulk = screen.getByRole('combobox', { name: 'Bulk move selected applications' });
      fireEvent.change(bulk, { target: { value: 'rejected' } });
      expect(confirm).toHaveBeenCalledWith(
        'Move 2 roles to Rejected? They leave your active pipeline.',
      );
      expect(api.updateApplication).not.toHaveBeenCalled();

      confirm.mockReturnValue(true);
      fireEvent.change(bulk, { target: { value: 'rejected' } });
      await waitFor(() => expect(api.updateApplication).toHaveBeenCalledTimes(2));
      await waitFor(() =>
        expect(api.push).toHaveBeenCalledWith(
          'Moved 2 roles to Rejected.',
          'good',
          expect.objectContaining({ label: 'Undo' }),
        ),
      );
      expect(api.push).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('status', { name: 'Pipeline action' }).textContent).toBe(
        'Moved 2 roles to Rejected.',
      );

      // Undo puts each role back where it was, in one step.
      api.updateApplication.mockClear();
      api.updateApplication.mockImplementation(async (id: string) => ({
        ok: true,
        data: app(id, 'applied'),
      }));
      const undo = api.push.mock.calls[0]![2] as { onClick: () => void };
      undo.onClick();
      await waitFor(() => expect(api.updateApplication).toHaveBeenCalledTimes(2));
      expect(api.updateApplication).toHaveBeenCalledWith('a', {
        status: 'applied',
        expectedUpdatedAt: UPDATED_AT,
      });
      expect(api.updateApplication).toHaveBeenCalledWith('b', {
        status: 'applied',
        expectedUpdatedAt: UPDATED_AT,
      });
      await waitFor(() =>
        expect(screen.getByRole('status', { name: 'Pipeline action' }).textContent).toBe(
          'Moved 2 roles back.',
        ),
      );
    } finally {
      window.confirm = original;
    }
  });

  it('keeps the filter and the table sort in the URL', async () => {
    serve([
      { ...app('a', 'saved'), jobTitle: 'Zeta' },
      { ...app('b', 'saved'), jobTitle: 'Alpha' },
    ]);
    renderPage('/jobs/pipeline?q=zeta');
    const filter = await screen.findByRole('searchbox', { name: 'Filter applications' });
    expect((filter as HTMLInputElement).value).toBe('zeta');
    expect(screen.queryByRole('button', { name: /^Alpha at Acme/ })).toBeNull();

    fireEvent.change(filter, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Role' }));
    await waitFor(() =>
      expect(screen.getByTestId('nav').textContent).toBe('REPLACE ?sort=title-asc'),
    );
    const rows = screen.getAllByRole('button', { name: / at Acme/ });
    expect(rows[0]!.getAttribute('data-application-id')).toBe('b');
  });

  it('says so and drops ?app= when a linked application is gone', async () => {
    serve([app('a', 'applied')]);
    api.getApplication.mockResolvedValue(null);
    renderPage('/jobs/pipeline?app=gone');

    await waitFor(() =>
      expect(api.push).toHaveBeenCalledWith(
        'That application is no longer on your tracker.',
        'info',
      ),
    );
    await waitFor(() => expect(screen.getByTestId('nav').textContent).toBe('REPLACE'));
  });

  it('puts focus back on the card after a stage move from the detail', async () => {
    serve([app('a', 'saved')]);
    api.updateApplication.mockResolvedValue({ ok: true, data: app('a', 'applied') });
    renderPage();
    fireEvent.click(await screen.findByRole('radio', { name: 'Board' }));
    try {
      fireEvent.click(await screen.findByRole('button', { name: /^Role a at Acme, Saved/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Role a' });
      fireEvent.change(dialog.querySelector('select')!, { target: { value: 'applied' } });
      await screen.findByRole('button', { name: /^Role a at Acme, Applied/ });
      closeSheet('Role a');
      await waitFor(() =>
        expect(document.activeElement).toBe(
          screen.getByRole('button', { name: /^Role a at Acme, Applied/ }),
        ),
      );
    } finally {
      fireEvent.click(screen.getByRole('radio', { name: 'Table' }));
    }
  });

  it('keeps closed, archived and inactive roles out of both views until history is shown', async () => {
    serve([
      app('a', 'in_progress'),
      app('b', 'rejected'),
      { ...app('c', 'applied'), historyReason: 'archived' },
      { ...app('d', 'saved'), historyReason: 'old' },
    ]);
    renderPage();
    const history = await screen.findByRole('button', { name: /Show history 3/ });
    expect(screen.getByText('1 active')).toBeTruthy();
    expect(screen.queryByText('Role b')).toBeNull();
    expect(screen.queryByText('Role c')).toBeNull();
    expect(screen.queryByText('Role d')).toBeNull();
    fireEvent.click(history);
    expect(await screen.findByText('Role b')).toBeTruthy();
    expect(screen.getByText('Archived')).toBeTruthy();
    expect(screen.getByText('Inactive · 60+ days')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Board' }));
    expect(await screen.findByRole('region', { name: 'Closed' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Hide history 3/ }));
    expect(screen.queryByRole('region', { name: 'Closed' })).toBeNull();
    expect(screen.queryByText('Role c')).toBeNull();
    expect(screen.queryByText('Role d')).toBeNull();
  });

  it('opens the Add application dialog from ?add=1 and exposes bulk Export CSV and ghosted auto-triage', async () => {
    const staleDate = new Date(Date.now() - 25 * DAY_MS).toISOString();
    serve([
      {
        ...app('stale-1', 'applied'),
        appliedAt: staleDate,
        updatedAt: staleDate,
      },
    ]);
    renderPage('/jobs/pipeline?add=1');
    expect(await screen.findByRole('dialog', { name: /Add application/i })).toBeTruthy();
    closeSheet('Add application');
    // Closed for good: a reload does not open it again, and the next link to it does.
    await waitFor(() => expect(screen.getByTestId('nav').textContent).toBe('REPLACE'));
    expect(screen.queryByRole('dialog', { name: /Add application/i })).toBeNull();

    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Role stale-1 at Acme' }));
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeTruthy();

    const signals = await openSignals();
    fireEvent.click(within(signals).getByRole('button', { name: /^Stale/i }));
    const banner = await screen.findByTestId('tracker-ghosted-triage-banner');
    expect(banner.textContent).toContain('Archive all to No response');
    expect(banner.textContent).toContain('Snooze 7d');
  });
});
