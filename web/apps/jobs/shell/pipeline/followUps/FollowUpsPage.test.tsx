/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { notifyApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { FollowUpsPage } from './FollowUpsPage';

const toast = vi.hoisted(() => ({ push: vi.fn() }));
const session = vi.hoisted(() => ({ userId: 'follow-ups-owner' }));

vi.mock('@linearbits/shared/ui/toast', () => ({
  useToast: () => ({ push: toast.push }),
}));

const mockGetFollowUpHistory = vi.fn();
const mockActOnFollowUp = vi.fn();
const mockDownloadTrackerXlsx = vi.fn();
const mockListAllApplicationsStrict = vi.fn();

vi.mock('@jobs/hooks/useSignedIn', () => ({
  useSignedInUserId: () => session.userId,
  useSignedIn: () => true,
}));

vi.mock('@jobs/shell/jobs/data/followUpsHistoryApi', () => ({
  getFollowUpHistory: (...args: unknown[]) => mockGetFollowUpHistory(...args),
}));

vi.mock('@jobs/shell/jobs/data/featuresApi', async (importActual) => {
  const actual = await importActual<Record<string, unknown>>();
  return {
    ...actual,
    actOnFollowUp: (...args: unknown[]) => mockActOnFollowUp(...args),
  };
});

vi.mock('@jobs/shell/jobs/data/jobsApi', async (importActual) => {
  const actual = await importActual<Record<string, unknown>>();
  return {
    ...actual,
    listAllApplicationsStrict: (...args: unknown[]) => mockListAllApplicationsStrict(...args),
    createApplication: vi.fn(),
  };
});

vi.mock('../applications/trackerXlsx', () => ({
  downloadTrackerXlsx: (...args: unknown[]) => mockDownloadTrackerXlsx(...args),
  parseXlsxWorkbook: vi.fn(),
}));

describe('FollowUpsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    session.userId = 'follow-ups-owner';
    mockListAllApplicationsStrict.mockResolvedValue({
      ok: true,
      applications: [],
      total: 0,
    });
    mockDownloadTrackerXlsx.mockResolvedValue(undefined);
    mockActOnFollowUp.mockResolvedValue({ ok: true, data: { ok: true } });
    mockGetFollowUpHistory.mockResolvedValue({
      due: [
        {
          id: 'app:app-1:explicit_reminder',
          targetType: 'application',
          applicationId: 'app-1',
          jobTitle: 'Senior Java Engineer',
          company: 'DueCo',
          status: 'applied',
          cadenceKind: 'explicit_reminder',
          priority: 1,
          daysWaiting: 3,
          reason: 'Check recruiter reply',
          suggestedSubject: 'Following up — Senior Java Engineer',
          suggestedBody: 'Hi team,\nChecking in!',
          dueAt: '2026-12-17T14:00:00Z',
        },
      ],
      upcoming: [
        {
          id: 'upcoming:app:app-2',
          targetType: 'application',
          applicationId: 'app-2',
          jobTitle: 'Data Platform Engineer',
          company: 'LaterCo',
          status: 'applied',
          cadenceKind: 'explicit_reminder',
          priority: 2,
          daysWaiting: 4,
          reason: 'Send architecture portfolio',
          suggestedSubject: 'Following up — Data Platform Engineer',
          suggestedBody: 'Hi team,\nPortfolio attached.',
          dueAt: '2026-12-21T14:00:00Z',
        },
      ],
      history: [
        {
          id: 'app_event:ev-1',
          targetType: 'application',
          applicationId: 'app-3',
          jobTitle: 'Frontend Lead',
          company: 'PastCo',
          kind: 'outreach',
          channel: 'linkedin',
          note: 'Sent LinkedIn note to hiring manager',
          occurredAt: '2026-12-16T10:00:00Z',
        },
      ],
      counts: { due: 1, upcoming: 1, history: 1 },
    });
  });

  afterEach(() => cleanup());

  it('keeps the fresh queue when the initial response arrives after a change event', async () => {
    let finishFirst!: (rows: unknown) => void;
    mockGetFollowUpHistory.mockReturnValueOnce(
      new Promise((resolve) => {
        finishFirst = resolve;
      }),
    );
    render(
      <MemoryRouter>
        <FollowUpsPage />
      </MemoryRouter>,
    );
    await waitFor(() => expect(mockGetFollowUpHistory).toHaveBeenCalledTimes(1));
    const signal = mockGetFollowUpHistory.mock.calls[0]![1] as AbortSignal;
    notifyApplicationsChanged(['app-1']);
    await screen.findByText(/Senior Java Engineer · DueCo/, {}, { timeout: 3_000 });
    expect(signal.aborted).toBe(true);
    await act(async () => {
      finishFirst({
        due: [],
        upcoming: [],
        history: [],
        counts: { due: 0, upcoming: 0, history: 0 },
      });
    });
    expect(screen.getByText(/Senior Java Engineer · DueCo/)).toBeTruthy();
  });

  it('discards an in-flight refresh when the signed-in account switches', async () => {
    const page = () => (
      <MemoryRouter>
        <FollowUpsPage />
      </MemoryRouter>
    );
    const { rerender } = render(page());
    await screen.findByText(/Senior Java Engineer · DueCo/);
    const previous = await mockGetFollowUpHistory.mock.results[0]!.value;
    let finishOld!: (rows: unknown) => void;
    mockGetFollowUpHistory.mockReturnValueOnce(
      new Promise((resolve) => {
        finishOld = resolve;
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Refresh follow-ups' }));
    await waitFor(() => expect(mockGetFollowUpHistory).toHaveBeenCalledTimes(2));
    const signal = mockGetFollowUpHistory.mock.calls[1]![1] as AbortSignal;

    session.userId = 'second-owner';
    mockGetFollowUpHistory.mockResolvedValue({
      ...previous,
      due: [{ ...previous.due[0], company: 'Second Account Company' }],
    });
    rerender(page());
    expect(screen.queryByText(/DueCo/)).toBeNull();
    await screen.findByText(/Second Account Company/);
    expect(signal.aborted).toBe(true);
    await act(async () => {
      finishOld(previous);
    });
    expect(screen.getByText(/Second Account Company/)).toBeTruthy();
    expect(screen.queryByText(/DueCo/)).toBeNull();
  });

  it('does not refresh the previous account when a pending Done action finishes', async () => {
    const page = () => (
      <MemoryRouter>
        <FollowUpsPage />
      </MemoryRouter>
    );
    const { rerender } = render(page());
    await screen.findByText(/Senior Java Engineer · DueCo/);
    let finishDone!: (value: unknown) => void;
    mockActOnFollowUp.mockReturnValueOnce(
      new Promise((resolve) => {
        finishDone = resolve;
      }),
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Done' })[0]!);
    await waitFor(() => expect(mockActOnFollowUp).toHaveBeenCalledOnce());
    session.userId = 'another-owner';
    rerender(page());
    await waitFor(() => expect(mockGetFollowUpHistory).toHaveBeenCalledTimes(2));
    await act(async () => {
      finishDone({ ok: true, data: { ok: true } });
    });
    expect(mockGetFollowUpHistory).toHaveBeenCalledTimes(2);
  });

  it('renders Due, Upcoming, and Completed History sections and filters by view/search', async () => {
    render(
      <MemoryRouter>
        <FollowUpsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/Due & Overdue \(1\)/)).toBeTruthy();
    expect(screen.getByText(/Upcoming \(1\)/)).toBeTruthy();
    expect(screen.getByText(/History \(1\)/)).toBeTruthy();
    expect(screen.getByText('Sent LinkedIn note to hiring manager')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Filter follow-ups'), {
      target: { value: 'LaterCo' },
    });
    expect(screen.queryByText(/Senior Java Engineer · DueCo/)).toBeNull();
    expect(screen.getByText(/Data Platform Engineer · LaterCo/)).toBeTruthy();

    // A filter that hides rows says so and offers every row again.
    expect(screen.queryByText('Nothing overdue right now.')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Clear filter' })[0]!);
    expect((screen.getByLabelText('Filter follow-ups') as HTMLInputElement).value).toBe('');
    expect(screen.queryByText('Nothing here matches your filter.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Follow up \+3d/ }));
    await waitFor(() =>
      expect(mockActOnFollowUp).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'snooze',
          applicationId: 'app-3',
          snoozeDays: 3,
        }),
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: /Export \.xlsx/ }));
    await waitFor(() => expect(mockDownloadTrackerXlsx).toHaveBeenCalledTimes(1));
  });

  it('identifies the scheduled date when completing an upcoming follow-up', async () => {
    render(
      <MemoryRouter>
        <FollowUpsPage />
      </MemoryRouter>,
    );
    const row = (await screen.findByText(/Data Platform Engineer · LaterCo/)).closest('li')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Done' }));
    expect(mockActOnFollowUp).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'done',
        applicationId: 'app-2',
        dueAt: '2026-12-21T14:00:00Z',
      }),
    );
  });

  it('shows one first step, and no filters, when there are no follow-ups of any kind', async () => {
    mockGetFollowUpHistory.mockResolvedValue({
      due: [],
      upcoming: [],
      history: [],
      counts: { due: 0, upcoming: 0, history: 0 },
    });
    render(
      <MemoryRouter initialEntries={['/jobs/follow-ups?tab=due']}>
        <FollowUpsPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Schedule your first follow-up')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open applications' }).getAttribute('href')).toBe(
      JOBS_PATHS.pipeline,
    );
    expect(screen.queryByText('Nothing overdue right now.')).toBeNull();
    expect(screen.queryByText(/No future follow-ups scheduled yet/)).toBeNull();
    expect(screen.queryByLabelText('Filter follow-ups')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Follow-up counts' })).toBeNull();
  });

  it('explains an empty list, with no filter to clear, once another list has something', async () => {
    const all = await mockGetFollowUpHistory();
    mockGetFollowUpHistory.mockResolvedValue({ ...all, due: [], upcoming: [] });
    render(
      <MemoryRouter>
        <FollowUpsPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Nothing overdue right now.')).toBeTruthy();
    expect(screen.getByText(/No future follow-ups scheduled yet/)).toBeTruthy();
    expect(screen.queryByText('Schedule your first follow-up')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear filter' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Filter follow-ups'), {
      target: { value: 'no such person' },
    });
    expect(screen.getByText('Nothing overdue right now.')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Clear filter' })).toHaveLength(1);
  });

  it('downloads nothing, and says so, when the applications cannot be read', async () => {
    mockListAllApplicationsStrict.mockResolvedValue({ ok: false, error: 'Server error' });
    render(
      <MemoryRouter>
        <FollowUpsPage />
      </MemoryRouter>,
    );
    await screen.findByText(/Due & Overdue \(1\)/);
    fireEvent.click(screen.getByRole('button', { name: /Export \.xlsx/ }));
    await waitFor(() =>
      expect(toast.push).toHaveBeenCalledWith(
        expect.stringContaining('nothing was exported'),
        'bad',
      ),
    );
    expect(mockDownloadTrackerXlsx).not.toHaveBeenCalled();
  });

  it('reloads quietly when an application changes elsewhere or the tab comes back', async () => {
    render(
      <MemoryRouter>
        <FollowUpsPage />
      </MemoryRouter>,
    );
    await screen.findByText(/Due & Overdue \(1\)/);
    const later = (await mockGetFollowUpHistory.mock.results[0]!.value) as Record<string, unknown>;
    mockGetFollowUpHistory.mockResolvedValue({
      ...later,
      due: [],
      counts: { due: 0, upcoming: 1, history: 1 },
    });
    notifyApplicationsChanged(['app-1']);
    await waitFor(() => expect(mockGetFollowUpHistory).toHaveBeenCalledTimes(2), {
      timeout: 3_000,
    });
    await waitFor(() => expect(screen.queryByText(/DueCo/)).toBeNull());

    // A failed background check leaves the list alone.
    mockGetFollowUpHistory.mockRejectedValue(new Error('Server error'));
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(mockGetFollowUpHistory).toHaveBeenCalledTimes(3), {
      timeout: 3_000,
    });
    expect(screen.queryByText('Server error')).toBeNull();
    expect(screen.getAllByText(/LaterCo/).length).toBeGreaterThan(0);
  });

  it('keeps a polished draft when the list reloads, until its follow-up changes', async () => {
    mockActOnFollowUp.mockResolvedValue({
      ok: true,
      data: { ok: true, polished: true, subject: 'Quick check-in', body: 'Polished words.' },
    });
    render(
      <MemoryRouter>
        <FollowUpsPage />
      </MemoryRouter>,
    );
    await screen.findByText(/Due & Overdue \(1\)/);
    fireEvent.click(screen.getAllByRole('button', { name: /Polish/ })[0]!);
    expect(await screen.findByText(/Polished words\./)).toBeTruthy();

    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(mockGetFollowUpHistory).toHaveBeenCalledTimes(2), {
      timeout: 3_000,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByText(/Polished words\./)).toBeTruthy();

    const first = (await mockGetFollowUpHistory.mock.results[0]!.value) as {
      due: Record<string, unknown>[];
    };
    mockGetFollowUpHistory.mockResolvedValue({
      ...first,
      due: [{ ...first.due[0], suggestedBody: 'A second message.' }],
    });
    notifyApplicationsChanged(['app-1']);
    expect(await screen.findByText(/A second message\./, {}, { timeout: 3_000 })).toBeTruthy();
    expect(screen.queryByText(/Polished words\./)).toBeNull();

    mockActOnFollowUp.mockResolvedValue({
      ok: true,
      data: { ok: true, polished: true, subject: 'Quick check-in', body: 'Polished again.' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: /Polish/ })[0]!);
    expect(await screen.findByText(/Polished again\./)).toBeTruthy();
    const loads = mockGetFollowUpHistory.mock.calls.length;
    notifyApplicationsChanged(['app-1']);
    await waitFor(() => expect(mockGetFollowUpHistory.mock.calls.length).toBeGreaterThan(loads), {
      timeout: 3_000,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByText(/Polished again\./)).toBeTruthy();
  });

  it('downloads nothing while the follow-ups themselves failed to load', async () => {
    mockGetFollowUpHistory.mockRejectedValue(new Error('Server error'));
    render(
      <MemoryRouter>
        <FollowUpsPage />
      </MemoryRouter>,
    );
    await screen.findByText('Server error');
    fireEvent.click(screen.getByRole('button', { name: /Export \.xlsx/ }));
    expect(toast.push).toHaveBeenCalledWith(expect.stringContaining('have not loaded'), 'bad');
    expect(mockDownloadTrackerXlsx).not.toHaveBeenCalled();
  });
});
