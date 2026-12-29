/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const apiMocks = vi.hoisted(() => ({
  listApplicants: vi.fn(),
  listJobs: vi.fn(),
  listMembers: vi.fn(),
  getApplicant: vi.fn(),
  listNotes: vi.fn(),
  listInterviews: vi.fn(),
  updateApplicantStage: vi.fn(),
  listThreads: vi.fn(),
  getThread: vi.fn(),
  replyToThread: vi.fn(),
}));

const track = vi.hoisted(() => vi.fn());
vi.mock('@/lib/analytics/track', () => ({ track }));

vi.mock('@jobs/platform/api/employerApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/platform/api/employerApi')>();
  return {
    ...actual,
    listEmployerApplicants: apiMocks.listApplicants,
    listEmployerJobs: apiMocks.listJobs,
    listEmployerMembers: apiMocks.listMembers,
    getEmployerApplicant: apiMocks.getApplicant,
    listEmployerApplicantNotes: apiMocks.listNotes,
    listEmployerInterviews: apiMocks.listInterviews,
    updateEmployerApplicantStage: apiMocks.updateApplicantStage,
    listEmployerMessageThreads: apiMocks.listThreads,
    getEmployerMessageThread: apiMocks.getThread,
    replyToEmployerMessageThread: apiMocks.replyToThread,
  };
});

vi.mock('./employerScorecardsApi', () => ({
  listApplicantScorecards: vi.fn(async () => ({
    scorecards: [],
    summary: { count: 0, averageScore: 0, recommendations: {} },
  })),
  upsertApplicantScorecard: vi.fn(),
  deleteApplicantScorecard: vi.fn(),
}));

import { EmployerCandidates } from './EmployerCandidates';
import { EmployerInbox } from './EmployerInbox';

const organization = {
  id: 'org-1',
  name: 'Acme',
  verificationStatus: 'verified' as const,
  currentUserRole: 'owner' as const,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}

const applicant = (id: string, name: string) => ({
  id,
  submissionId: id,
  jobId: 'job-1',
  jobTitle: 'Platform Engineer',
  candidateName: name,
  candidateEmail: `${name.toLowerCase()}@example.com`,
  stage: 'new' as const,
  submittedAt: '2026-07-28T00:00:00.000Z',
  updatedAt: '2026-07-28T00:00:00.000Z',
});

const applicantDetail = (id: string, name: string) => ({
  ...applicant(id, name),
  coverLetter: `${name} cover letter`,
  answers: [],
  stageHistory: [],
});

const thread = (id: string, name: string) => ({
  id,
  subject: `${name} subject`,
  applicantId: `applicant-${id}`,
  applicantName: name,
  participantEmail: `${name.toLowerCase()}@example.com`,
  preview: `${name} preview`,
  unreadCount: 1,
  lastMessageAt: '2026-07-28T00:00:00.000Z',
});

describe('employer detail concurrency', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.listJobs.mockResolvedValue([]);
    apiMocks.listMembers.mockResolvedValue([]);
    apiMocks.listNotes.mockResolvedValue([]);
    apiMocks.listInterviews.mockResolvedValue([]);
    apiMocks.updateApplicantStage.mockImplementation(
      async (_organizationId: string, _id: string, stage: string) => ({
        ...applicant('candidate-a', 'Alice'),
        stage,
      }),
    );
    Object.defineProperty(window, 'confirm', {
      configurable: true,
      value: vi.fn(() => true),
    });
  });

  it('loads a single bounded board page instead of the whole pipeline', async () => {
    const pageOne = Array.from({ length: 50 }, (_, index) =>
      applicant(`candidate-${index}`, `Candidate ${index}`),
    );
    apiMocks.listApplicants.mockResolvedValue({
      items: pageOne,
      total: 75,
      limit: 500,
      offset: 0,
    });

    render(<EmployerCandidates organization={organization} />);

    expect(await screen.findByRole('button', { name: /Candidate 0/ })).toBeTruthy();
    // Board mode has no list-style pagination…
    expect(screen.queryByRole('button', { name: 'Previous' })).toBeNull();
    // …and it is bounded to one CANDIDATE_BOARD_LIMIT page — never an unbounded
    // walk to offset 50 that pulls the entire pipeline into memory.
    expect(apiMocks.listApplicants).toHaveBeenCalledWith(
      'org-1',
      expect.objectContaining({ limit: 500, offset: 0 }),
    );
    expect(apiMocks.listApplicants).not.toHaveBeenCalledWith(
      'org-1',
      expect.objectContaining({ offset: 50 }),
    );
    // When the pipeline exceeds the loaded page, the board says so.
    expect(screen.getByText(/Showing the first 50 of 75/)).toBeTruthy();
  });

  it('keeps the latest candidate visible when an older request resolves last', async () => {
    const alice = deferred<ReturnType<typeof applicantDetail>>();
    const bob = deferred<ReturnType<typeof applicantDetail>>();
    apiMocks.listApplicants.mockResolvedValue({
      items: [applicant('candidate-a', 'Alice'), applicant('candidate-b', 'Bob')],
      total: 2,
      limit: 100,
      offset: 0,
    });
    apiMocks.getApplicant.mockImplementation((_organizationId: string, id: string) =>
      id === 'candidate-a' ? alice.promise : bob.promise,
    );

    render(<EmployerCandidates organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: /Alice/ }));
    fireEvent.click(screen.getByRole('button', { name: /Bob/ }));
    await act(async () => {
      bob.resolve(applicantDetail('candidate-b', 'Bob'));
      await Promise.resolve();
    });
    expect(await screen.findByRole('heading', { name: 'Bob' })).toBeTruthy();

    await act(async () => {
      alice.resolve(applicantDetail('candidate-a', 'Alice'));
      await Promise.resolve();
    });
    expect(screen.getByRole('heading', { name: 'Bob' })).toBeTruthy();
    expect(screen.queryByText('Alice cover letter')).toBeNull();
  });

  it('opens the candidate a deep link names, even off the first page, and consumes the link', async () => {
    apiMocks.listApplicants.mockResolvedValue({
      items: [applicant('candidate-a', 'Alice')],
      total: 1,
      limit: 100,
      offset: 0,
    });
    apiMocks.getApplicant.mockResolvedValue(applicantDetail('candidate-z', 'Zed'));
    const onApplicantOpened = vi.fn();

    render(
      <EmployerCandidates
        organization={organization}
        initialApplicantId="candidate-z"
        onApplicantOpened={onApplicantOpened}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Zed' })).toBeTruthy();
    expect(apiMocks.getApplicant).toHaveBeenCalledWith('org-1', 'candidate-z');
    expect(onApplicantOpened).toHaveBeenCalledTimes(1);
    expect(onApplicantOpened).toHaveBeenCalledWith('candidate-z');
  });

  it('keeps the latest applicant page when an older refresh resolves last', async () => {
    const older = deferred<{
      items: ReturnType<typeof applicant>[];
      total: number;
      limit: number;
      offset: number;
    }>();
    const newer = deferred<{
      items: ReturnType<typeof applicant>[];
      total: number;
      limit: number;
      offset: number;
    }>();
    apiMocks.listApplicants.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);

    const view = render(<EmployerCandidates organization={organization} refreshVersion={0} />);
    view.rerender(<EmployerCandidates organization={organization} refreshVersion={1} />);
    await waitFor(() => expect(apiMocks.listApplicants).toHaveBeenCalledTimes(2));

    await act(async () => {
      newer.resolve({
        items: [applicant('candidate-b', 'Bob')],
        total: 1,
        limit: 50,
        offset: 0,
      });
      await Promise.resolve();
    });
    expect(await screen.findByRole('button', { name: /Bob/ })).toBeTruthy();

    await act(async () => {
      older.resolve({
        items: [applicant('candidate-a', 'Alice')],
        total: 1,
        limit: 50,
        offset: 0,
      });
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: /Bob/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Alice/ })).toBeNull();
  });

  it('keeps picks from earlier pages for Compare and a refresh keeps the board in place', async () => {
    apiMocks.listApplicants.mockImplementation(
      async (_organizationId: string, query: { offset?: number }) => ({
        items: query.offset
          ? [applicant('candidate-b', 'Bob')]
          : [applicant('candidate-a', 'Alice')],
        total: 51,
        limit: 50,
        offset: query.offset ?? 0,
      }),
    );
    const view = render(<EmployerCandidates organization={organization} refreshVersion={0} />);
    fireEvent.click(await screen.findByRole('radio', { name: 'List layout' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Alice' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Bob' }));

    fireEvent.click(screen.getByRole('button', { name: /Compare/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Alice')).toBeTruthy();
    expect(within(dialog).getByText('Bob')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close comparison' }));

    const refresh = deferred<{
      items: ReturnType<typeof applicant>[];
      total: number;
      limit: number;
      offset: number;
    }>();
    apiMocks.listApplicants.mockReturnValueOnce(refresh.promise);
    view.rerender(<EmployerCandidates organization={organization} refreshVersion={1} />);
    expect(await screen.findByText('Updating…')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Select Bob' })).toBeTruthy();
    expect(screen.queryByRole('status', { name: 'Loading candidates' })).toBeNull();
    await act(async () => {
      refresh.resolve({
        items: [applicant('candidate-b', 'Bob')],
        total: 51,
        limit: 50,
        offset: 50,
      });
      await Promise.resolve();
    });
  });

  it('keeps the candidates when a refresh fails, but not under a filter they do not answer', async () => {
    apiMocks.listApplicants.mockResolvedValueOnce({
      items: [applicant('candidate-a', 'Alice')],
      total: 1,
      limit: 100,
      offset: 0,
    });
    const view = render(<EmployerCandidates organization={organization} refreshVersion={0} />);
    expect(await screen.findByRole('button', { name: /Alice/ })).toBeTruthy();

    apiMocks.listApplicants.mockRejectedValue(new Error('offline'));
    view.rerender(<EmployerCandidates organization={organization} refreshVersion={1} />);
    expect(await screen.findByText(/Could not refresh, so this may be out of date/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Alice/ })).toBeTruthy();

    const search = screen.getByPlaceholderText('Search candidates');
    fireEvent.change(search, { target: { value: 'bob' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    await waitFor(() => expect(screen.queryByRole('button', { name: /Alice/ })).toBeNull());
    expect(await screen.findByRole('button', { name: /try again|retry/i })).toBeTruthy();
    expect(screen.queryByText(/Could not refresh, so/)).toBeNull();
  });

  it('keeps team assignment controls when only job references fail', async () => {
    apiMocks.listApplicants.mockResolvedValue({
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
    });
    apiMocks.listJobs.mockRejectedValue(new Error('Job directory unavailable'));
    apiMocks.listMembers.mockResolvedValue([
      {
        id: 'member-1',
        organizationId: 'org-1',
        profileId: 'profile-1',
        displayName: 'Riley Recruiter',
        role: 'recruiter',
        status: 'active',
      },
    ]);

    render(<EmployerCandidates organization={organization} />);

    expect(
      await screen.findByText(/Role filters are unavailable: Job directory unavailable/),
    ).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Riley Recruiter' })).toBeTruthy();
  });

  it('selects only the candidates a quick triage filter leaves on screen', async () => {
    apiMocks.listApplicants.mockResolvedValue({
      items: [
        { ...applicant('candidate-a', 'Alice'), assigneeProfileId: 'p-1', assigneeName: 'Riley' },
        applicant('candidate-b', 'Bob'),
      ],
      total: 2,
      limit: 50,
      offset: 0,
    });
    render(<EmployerCandidates organization={organization} />);
    await screen.findByRole('button', { name: /Alice/ });

    fireEvent.click(screen.getByRole('button', { name: 'Unassigned' }));
    expect(screen.queryByRole('button', { name: /Alice/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More candidate actions' }));
    fireEvent.click(await screen.findByRole('button', { name: /Select shown/ }));

    expect(await screen.findByText('selected')).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: 'Select Bob' }) as HTMLInputElement).checked).toBe(
      true,
    );
    // Alice is filtered out, so she must not be picked behind the filter.
    expect(screen.getByText('selected').parentElement?.textContent).toMatch(/^1\s*selected/);
  });

  it('requires confirmation before moving an application into a final stage', async () => {
    apiMocks.listApplicants.mockResolvedValue({
      items: [applicant('candidate-a', 'Alice')],
      total: 1,
      limit: 50,
      offset: 0,
    });
    const confirm = vi.fn(() => false);
    Object.defineProperty(window, 'confirm', { configurable: true, value: confirm });

    render(<EmployerCandidates organization={organization} />);
    const stage = await screen.findByLabelText('Stage for Alice');
    fireEvent.change(stage, { target: { value: 'rejected' } });

    expect(confirm).toHaveBeenCalledWith(
      'Move Alice to Rejected? This is a final stage and cannot be reopened.',
    );
    await act(async () => {});
    expect(apiMocks.updateApplicantStage).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    fireEvent.change(stage, { target: { value: 'hired' } });
    await waitFor(() =>
      expect(apiMocks.updateApplicantStage).toHaveBeenCalledWith('org-1', 'candidate-a', 'hired'),
    );
    await waitFor(() => expect(track).toHaveBeenCalledWith('jobs_candidate_advance'));
    expect(track).not.toHaveBeenCalledWith('jobs_candidate_reject');
  });

  it('searches candidates once typing settles, and at once on Enter', async () => {
    apiMocks.listApplicants.mockResolvedValue({
      items: [applicant('candidate-a', 'Alice')],
      total: 1,
      limit: 500,
      offset: 0,
    });
    render(<EmployerCandidates organization={organization} />);
    await screen.findByRole('button', { name: /Alice/ });
    const loads = apiMocks.listApplicants.mock.calls.length;
    const box = screen.getByPlaceholderText('Search candidates');

    for (const text of ['A', 'Al', 'Ali']) fireEvent.change(box, { target: { value: text } });
    expect(apiMocks.listApplicants).toHaveBeenCalledTimes(loads);
    await waitFor(() => expect(apiMocks.listApplicants).toHaveBeenCalledTimes(loads + 1));
    expect(apiMocks.listApplicants).toHaveBeenLastCalledWith(
      'org-1',
      expect.objectContaining({ q: 'Ali' }),
    );

    fireEvent.change(box, { target: { value: 'Alice' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(apiMocks.listApplicants).toHaveBeenCalledTimes(loads + 2);
    expect(apiMocks.listApplicants).toHaveBeenLastCalledWith(
      'org-1',
      expect.objectContaining({ q: 'Alice' }),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(apiMocks.listApplicants).toHaveBeenCalledTimes(loads + 2);
  });

  it('searches the inbox once typing settles', async () => {
    apiMocks.listThreads.mockResolvedValue({
      items: [thread('thread-a', 'Alice')],
      total: 1,
      limit: 100,
      offset: 0,
    });
    render(<EmployerInbox organization={organization} />);
    await screen.findByRole('button', { name: /Alice/ });
    const loads = apiMocks.listThreads.mock.calls.length;
    const box = screen.getByPlaceholderText('Search conversations');

    for (const text of ['B', 'Bo', 'Bob']) fireEvent.change(box, { target: { value: text } });
    expect(apiMocks.listThreads).toHaveBeenCalledTimes(loads);
    await waitFor(() => expect(apiMocks.listThreads).toHaveBeenCalledTimes(loads + 1));
    expect(apiMocks.listThreads).toHaveBeenLastCalledWith(
      'org-1',
      expect.objectContaining({ q: 'Bob' }),
    );
  });

  it('tells an empty inbox from a search with no match, and shows everything again', async () => {
    const none = { items: [], total: 0, limit: 100, offset: 0 };
    apiMocks.listThreads.mockResolvedValue(none);
    render(<EmployerInbox organization={organization} />);
    expect(await screen.findByText('No conversations yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull();

    fireEvent.click(screen.getByRole('radio', { name: 'Unread' }));
    expect(await screen.findByText('No conversations match')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(await screen.findByText('No conversations yet')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'All' }).getAttribute('aria-checked')).toBe('true');
  });

  it('keeps the latest inbox thread visible and routes its reply correctly', async () => {
    const alice = deferred<ReturnType<typeof thread> & { messages: [] }>();
    const bob = deferred<ReturnType<typeof thread> & { messages: [] }>();
    apiMocks.listThreads.mockResolvedValue({
      items: [thread('thread-a', 'Alice'), thread('thread-b', 'Bob')],
      total: 2,
      limit: 100,
      offset: 0,
    });
    apiMocks.getThread.mockImplementation((_organizationId: string, id: string) =>
      id === 'thread-a' ? alice.promise : bob.promise,
    );
    apiMocks.replyToThread.mockResolvedValue({
      message: {
        id: 'message-1',
        threadId: 'thread-b',
        direction: 'outbound',
        body: 'Hello Bob',
        sentAt: '2026-07-28T00:01:00.000Z',
      },
      created: true,
    });

    render(<EmployerInbox organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: /Alice/ }));
    fireEvent.click(screen.getByRole('button', { name: /Bob/ }));
    await act(async () => {
      bob.resolve({ ...thread('thread-b', 'Bob'), messages: [] });
      await Promise.resolve();
    });
    expect(await screen.findByRole('heading', { name: 'Bob subject' })).toBeTruthy();

    await act(async () => {
      alice.resolve({ ...thread('thread-a', 'Alice'), messages: [] });
      await Promise.resolve();
    });
    expect(screen.getByRole('heading', { name: 'Bob subject' })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Reply to candidate'), {
      target: { value: 'Hello Bob' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(apiMocks.replyToThread).toHaveBeenCalledWith(
      'org-1',
      'thread-b',
      'Hello Bob',
      expect.any(String),
    );
  });

  it('keeps reply drafts per thread and reuses the key when a send is retried', async () => {
    apiMocks.listThreads.mockResolvedValue({
      items: [thread('thread-a', 'Alice'), thread('thread-b', 'Bob')],
      total: 2,
      limit: 50,
      offset: 0,
    });
    apiMocks.getThread.mockImplementation((_organizationId: string, id: string) =>
      Promise.resolve({ ...thread(id, id === 'thread-a' ? 'Alice' : 'Bob'), messages: [] }),
    );
    apiMocks.replyToThread
      .mockRejectedValueOnce(new Error('Temporary delivery failure'))
      .mockResolvedValueOnce({
        message: {
          id: 'message-2',
          threadId: 'thread-b',
          direction: 'outbound',
          body: 'Hello Bob',
          sentAt: '2026-07-28T00:01:00.000Z',
        },
        created: false,
      });

    render(<EmployerInbox organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: /Alice/ }));
    const reply = await screen.findByLabelText('Reply to candidate');
    fireEvent.change(reply, { target: { value: 'Alice draft' } });

    fireEvent.click(screen.getByRole('button', { name: /Bob/ }));
    expect(
      ((await screen.findByLabelText('Reply to candidate')) as HTMLTextAreaElement).value,
    ).toBe('');
    fireEvent.change(screen.getByLabelText('Reply to candidate'), {
      target: { value: 'Hello Bob' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    expect(await screen.findByText('Temporary delivery failure')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    await waitFor(() => expect(apiMocks.replyToThread).toHaveBeenCalledTimes(2));

    const firstKey = apiMocks.replyToThread.mock.calls[0]?.[3];
    expect(firstKey).toEqual(expect.any(String));
    expect(apiMocks.replyToThread.mock.calls[1]?.[3]).toBe(firstKey);

    fireEvent.click(screen.getByRole('button', { name: /Alice/ }));
    expect(
      ((await screen.findByLabelText('Reply to candidate')) as HTMLTextAreaElement).value,
    ).toBe('Alice draft');
  });

  it('clears a confirmed reply draft when the recruiter switches threads mid-send', async () => {
    const replyResult = deferred<{
      message: {
        id: string;
        threadId: string;
        direction: 'outbound';
        body: string;
        sentAt: string;
      };
      created: boolean;
    }>();
    apiMocks.listThreads.mockResolvedValue({
      items: [thread('thread-a', 'Alice'), thread('thread-b', 'Bob')],
      total: 2,
      limit: 50,
      offset: 0,
    });
    apiMocks.getThread.mockImplementation((_organizationId: string, id: string) =>
      Promise.resolve({ ...thread(id, id === 'thread-a' ? 'Alice' : 'Bob'), messages: [] }),
    );
    apiMocks.replyToThread.mockReturnValue(replyResult.promise);

    render(<EmployerInbox organization={organization} />);
    fireEvent.click(await screen.findByRole('button', { name: /Alice/ }));
    fireEvent.change(await screen.findByLabelText('Reply to candidate'), {
      target: { value: 'Hello Alice' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    fireEvent.click(screen.getByRole('button', { name: /Bob/ }));

    await act(async () => {
      replyResult.resolve({
        message: {
          id: 'message-3',
          threadId: 'thread-a',
          direction: 'outbound',
          body: 'Hello Alice',
          sentAt: '2026-07-28T00:02:00.000Z',
        },
        created: true,
      });
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole('button', { name: /Alice/ }));
    expect(
      ((await screen.findByLabelText('Reply to candidate')) as HTMLTextAreaElement).value,
    ).toBe('');
    expect(apiMocks.replyToThread).toHaveBeenCalledTimes(1);
  });

  it('resets page synchronously on filter change without double-fetching and aborts stale requests (F070)', async () => {
    const signals: AbortSignal[] = [];
    const pageItems = Array.from({ length: 50 }, (_, i) => applicant(`cand-${i}`, `Cand ${i}`));
    apiMocks.listJobs.mockResolvedValue([
      { id: 'job-2', title: 'Staff Engineer', status: 'published' },
    ]);
    apiMocks.listApplicants.mockImplementation(
      (_orgId: string, filters: { offset?: number; signal?: AbortSignal }) => {
        if (filters.signal) signals.push(filters.signal);
        return Promise.resolve({
          items: pageItems,
          total: 120,
          limit: 50,
          offset: filters.offset ?? 0,
        });
      },
    );

    render(<EmployerCandidates organization={organization} />);
    await screen.findByRole('button', { name: /Cand 0/ });
    // Switch to list layout and advance to page 2 (offset 50).
    fireEvent.click(screen.getByRole('radio', { name: 'List layout' }));
    await waitFor(() =>
      expect(apiMocks.listApplicants).toHaveBeenLastCalledWith(
        'org-1',
        expect.objectContaining({ limit: 50, offset: 0 }),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() =>
      expect(apiMocks.listApplicants).toHaveBeenLastCalledWith(
        'org-1',
        expect.objectContaining({ limit: 50, offset: 50 }),
      ),
    );

    const callsBeforeFilter = apiMocks.listApplicants.mock.calls.length;
    fireEvent.change(screen.getByLabelText('Filter by role'), { target: { value: 'job-2' } });
    await waitFor(() =>
      expect(apiMocks.listApplicants).toHaveBeenLastCalledWith(
        'org-1',
        expect.objectContaining({ jobId: 'job-2', offset: 0 }),
      ),
    );
    // Exactly ONE fetch triggered for the filter change (no trailing double-fetch at offset 50).
    expect(apiMocks.listApplicants.mock.calls.length).toBe(callsBeforeFilter + 1);
    expect(signals.length).toBeGreaterThanOrEqual(3);
  });
});
