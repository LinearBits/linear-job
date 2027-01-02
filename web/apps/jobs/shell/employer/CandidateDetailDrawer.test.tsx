/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => ({
  getApplicant: vi.fn(),
  getResume: vi.fn(),
  listNotes: vi.fn(),
  listInterviews: vi.fn(),
  createInterview: vi.fn(),
  addNote: vi.fn(),
  listThreads: vi.fn(),
  createInterviewSession: vi.fn(),
  deleteInterviewSession: vi.fn(),
  listEventTypes: vi.fn(),
  copyText: vi.fn(),
  track: vi.fn(),
  gate: { interview: true, scheduling: true },
}));

vi.mock('@jobs/platform/api/employerApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/platform/api/employerApi')>()),
  getEmployerApplicant: api.getApplicant,
  listEmployerApplicantNotes: api.listNotes,
  listEmployerInterviews: api.listInterviews,
  createEmployerInterview: api.createInterview,
  addEmployerApplicantNote: api.addNote,
  listEmployerMessageThreads: api.listThreads,
}));
vi.mock('@jobs/platform/api/applicantResumeApi', () => ({
  getApplicantResumeSections: api.getResume,
}));
vi.mock('./employerScorecardsApi', () => ({
  listApplicantScorecards: vi.fn(async () => ({
    scorecards: [],
    summary: { count: 0, averageScore: 0, recommendations: {} },
  })),
  upsertApplicantScorecard: vi.fn(),
  deleteApplicantScorecard: vi.fn(),
}));
vi.mock('@/platform/api/interviewApi', () => ({
  createInterviewSession: api.createInterviewSession,
  deleteInterviewSession: api.deleteInterviewSession,
}));
vi.mock('@/platform/api/calendlyApi', () => ({ listEventTypes: api.listEventTypes }));
vi.mock('@jobs/shell/pipeline/useSchedulingAvailable', () => ({
  useSchedulingAvailable: () => api.gate.scheduling,
}));
vi.mock('@/surfaces/career/calendly/calendlyUi', () => ({
  publicBookingUrl: (token: string) => `https://linearbits.test/book/${token}`,
}));
vi.mock('@/shell/config/FeatureGate', () => ({
  useFeatureGate: () => (flags: string[]) => !flags.includes('interview') || api.gate.interview,
}));
vi.mock('@/lib/analytics/track', () => ({ track: api.track }));
vi.mock('@/platform/clipboard', () => ({ copyText: api.copyText }));
vi.mock('@jobs/shell/components/LearnLink', () => ({
  LearnLink: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { hasUnsavedEdits } from '@jobs/hooks/useUnsavedEdits';
import { EmployerApiError } from '@jobs/platform/api/employerApi';
import { ApiRequestError } from '@jobs/platform/api/platformClient';
import { CandidateDetailDrawer } from './CandidateDetailDrawer';
import { INTERVIEW_ROUNDS } from './interviewTemplates';

const organization = {
  id: 'org-1',
  name: 'Acme',
  verificationStatus: 'verified' as const,
  currentUserRole: 'owner' as const,
};

const applicant = {
  id: 'sub-1',
  submissionId: 'sub-1',
  jobId: 'job-1',
  jobTitle: 'Senior Backend Engineer',
  candidateName: 'Ada Lovelace',
  candidateEmail: 'ada@example.test',
  stage: 'screening' as const,
  submittedAt: '2026-11-01T00:00:00Z',
  answers: [],
};

function renderDrawer(overrides: Partial<Parameters<typeof CandidateDetailDrawer>[0]> = {}) {
  const props = {
    organization,
    applicantKey: 'sub-1',
    members: [],
    refreshVersion: 0,
    onClose: vi.fn(),
    onApplicantChange: vi.fn(),
    onMove: vi.fn(async () => null),
    onAssign: vi.fn(async () => null),
    ...overrides,
  };
  render(
    <MemoryRouter>
      <CandidateDetailDrawer {...props} />
    </MemoryRouter>,
  );
  return props;
}

describe('CandidateDetailDrawer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.gate.interview = true;
    api.gate.scheduling = true;
    api.getApplicant.mockResolvedValue(applicant);
    api.listNotes.mockResolvedValue([]);
    api.listInterviews.mockResolvedValue([]);
    api.listEventTypes.mockResolvedValue([]);
    api.copyText.mockResolvedValue(true);
    api.createInterviewSession.mockResolvedValue({
      ok: true,
      status: 200,
      data: { id: 'board-1', roomCode: null, guestToken: 'guest-token-1' },
    });
    api.deleteInterviewSession.mockResolvedValue({
      ok: true,
      status: 200,
      data: { id: 'board-1', deleted: true },
    });
    api.createInterview.mockImplementation(
      async (_org: string, _id: string, input: Record<string, string>) => ({
        id: 'interview-1',
        organizationId: 'org-1',
        submissionId: 'sub-1',
        createdByProfileId: 'p1',
        status: 'scheduled',
        createdAt: '2026-11-10T00:00:00Z',
        updatedAt: '2026-11-10T00:00:00Z',
        ...input,
      }),
    );
  });
  afterEach(cleanup);

  it('explains the résumé and takes a question into the team note', async () => {
    api.getApplicant.mockResolvedValue({
      ...applicant,
      submittedResume: { filename: 'ada.pdf', downloadUrl: 'https://example.test/ada' },
    });
    api.getResume.mockResolvedValue({
      contact: { name: 'Ada Lovelace', email: '', phone: '', location: '', links: [] },
      summary: '',
      skills: [{ name: 'Kafka', category: 'Data', tags: [], weight: 1 }],
      experience: [],
      projects: [],
      education: [],
      certifications: [],
    });
    renderDrawer();

    fireEvent.click(await screen.findByRole('button', { name: 'Kafka' }));
    const card = within(screen.getByRole('dialog', { name: 'About Kafka' }));
    fireEvent.click(card.getByRole('button', { name: /^Add question: You list Kafka/ }));
    expect((screen.getByLabelText('New note') as HTMLTextAreaElement).value).toBe(
      'Ask: You list Kafka. Where did you last use it, and what for?',
    );
  });

  it('still offers the file when the résumé has no readable copy', async () => {
    api.getApplicant.mockResolvedValue({
      ...applicant,
      submittedResume: { filename: 'ada.pdf', downloadUrl: 'https://example.test/ada' },
    });
    api.getResume.mockRejectedValue(new ApiRequestError('not found', 404));
    renderDrawer();
    expect(await screen.findByText('ada.pdf')).toBeTruthy();
    await waitFor(() => expect(screen.queryByLabelText('Loading the résumé')).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('link', { name: 'Open' }).getAttribute('href')).toBe(
      'https://example.test/ada',
    );
  });

  it('schedules in a new Interview Room and sends the candidate its invite link', async () => {
    const props = renderDrawer();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule interview' }));
    expect(screen.getByRole('radio', { name: /LinearBits Interview Room/ })).toHaveProperty(
      'checked',
      true,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Create room and notify' }));

    await waitFor(() => expect(api.createInterview).toHaveBeenCalledTimes(1));
    expect(api.createInterviewSession).toHaveBeenCalledWith(
      'Senior Backend Engineer · Ada Lovelace',
    );
    const input = api.createInterview.mock.calls[0]![2] as { meetingUrl: string };
    expect(input.meetingUrl).toContain('/interview');
    expect(input.meetingUrl).toContain('guestToken=guest-token-1');
    expect(await screen.findByRole('link', { name: /Open Interview Room/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Copy candidate link/ })).toBeTruthy();
    expect(api.track).toHaveBeenCalledWith('jobs_interview_book', { signed_in: 'yes' });
    expect(props.onApplicantChange).toHaveBeenCalledWith(
      expect.objectContaining({ stage: 'interview' }),
    );
  });

  it('sets the length and the plan from a round, and keeps a note someone wrote', async () => {
    renderDrawer();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule interview' }));
    const value = (label: RegExp) => (screen.getByLabelText(label) as HTMLInputElement).value;
    const minutes = () =>
      (new Date(value(/^Ends/)).getTime() - new Date(value(/^Starts/)).getTime()) / 60_000;
    const rounds = within(screen.getByRole('group', { name: 'Interview round' }));
    const [first, second] = INTERVIEW_ROUNDS;

    fireEvent.click(rounds.getByRole('button', { name: first!.title }));
    expect(minutes()).toBe(first!.minutes);
    expect(value(/^Note for your team/)).toBe(first!.agenda);
    fireEvent.click(rounds.getByRole('button', { name: second!.title }));
    expect(value(/^Note for your team/)).toBe(second!.agenda);

    fireEvent.change(screen.getByLabelText(/^Note for your team/), {
      target: { value: 'Ask about the outage.' },
    });
    fireEvent.click(rounds.getByRole('button', { name: first!.title }));
    expect(value(/^Note for your team/)).toBe('Ask about the outage.');

    fireEvent.click(screen.getByRole('button', { name: 'Create room and notify' }));
    await waitFor(() =>
      expect(api.createInterviewSession).toHaveBeenCalledWith(
        `${first!.title} · Senior Backend Engineer · Ada Lovelace`,
      ),
    );
  });

  it('falls back to a plain meeting link when Interview Room is not open', async () => {
    api.gate.interview = false;
    renderDrawer();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule interview' }));
    expect(screen.queryByRole('radio', { name: /LinearBits Interview Room/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('Meeting link'), {
      target: { value: 'https://meet.example.test/abc' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Schedule and notify' }));

    await waitFor(() => expect(api.createInterview).toHaveBeenCalledTimes(1));
    expect(api.createInterviewSession).not.toHaveBeenCalled();
    expect(api.createInterview.mock.calls[0]![2]).toMatchObject({
      meetingUrl: 'https://meet.example.test/abc',
    });
  });

  it('counts the times, the place and a link in use as unsaved', async () => {
    renderDrawer();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule interview' }));
    const set = (label: string | RegExp, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    const ends = screen.getByLabelText<HTMLInputElement>(/^Ends/).value;
    expect(hasUnsavedEdits()).toBe(false);

    set(/^Ends/, '2099-03-04T10:45');
    expect(hasUnsavedEdits()).toBe(true);
    set(/^Ends/, ends);
    expect(hasUnsavedEdits()).toBe(false);

    fireEvent.click(screen.getByRole('radio', { name: /Another video link/ }));
    expect(hasUnsavedEdits()).toBe(true);
    set('Meeting link', 'https://meet.example.test/abc');
    fireEvent.click(screen.getByRole('radio', { name: /LinearBits Interview Room/ }));
    expect(hasUnsavedEdits()).toBe(false);

    set(/^Starts/, '2099-03-04T10:00');
    expect(hasUnsavedEdits()).toBe(true);
  });

  it('sends no location left over from another way to meet', async () => {
    renderDrawer();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule interview' }));
    fireEvent.click(screen.getByRole('radio', { name: /Another video link/ }));
    fireEvent.change(screen.getByLabelText(/^Location/), { target: { value: 'Old office' } });
    fireEvent.click(screen.getByRole('radio', { name: /LinearBits Interview Room/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Create room and notify' }));
    await waitFor(() => expect(api.createInterview).toHaveBeenCalledTimes(1));
    expect(api.createInterview.mock.calls[0]![2]).not.toHaveProperty('location');
  });

  it('stays open while a note saves', async () => {
    let finish: (note: unknown) => void = () => {};
    api.addNote.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    const props = renderDrawer();
    fireEvent.change(await screen.findByLabelText('New note'), { target: { value: 'Strong' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    const escape = () => act(async () => void fireEvent.keyDown(document, { key: 'Escape' }));
    await escape();
    expect(confirm).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();

    await act(async () => finish({ id: 'n1', body: 'Strong', createdAt: '2026-11-10T00:00:00Z' }));
    await escape();
    expect(confirm).not.toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('keeps the interview length when the start moves and refuses a start in the past', async () => {
    renderDrawer();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule interview' }));
    const starts = screen.getByLabelText(/^Starts/) as HTMLInputElement;
    const ends = screen.getByLabelText(/^Ends/) as HTMLInputElement;
    fireEvent.change(starts, { target: { value: '2099-03-04T10:00' } });
    fireEvent.change(ends, { target: { value: '2099-03-04T10:45' } });
    fireEvent.change(starts, { target: { value: '2099-03-04T14:00' } });
    expect(ends.value).toBe('2099-03-04T14:45');

    fireEvent.change(starts, { target: { value: '2001-03-04T14:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create room and notify' }));
    expect(await screen.findByText('Choose a start time in the future.')).toBeTruthy();
    expect(api.createInterview).not.toHaveBeenCalled();
  });

  it('offers the interviewer’s booking link so the candidate can pick a time', async () => {
    api.listEventTypes.mockResolvedValue([
      {
        id: 'et-1',
        title: 'Backend loop',
        publicToken: 'tok',
        linkEnabled: true,
        status: 'active',
        kind: 'interview',
        jobTitle: 'Senior Backend Engineer',
        jobCompany: 'Acme',
      },
    ]);
    renderDrawer();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule interview' }));
    expect(await screen.findByText(/your booking link “Backend loop”/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Copy booking link/ })).toBeTruthy();
  });

  it('never offers an unrelated role, application, company or inactive link', async () => {
    const type = {
      id: 'et-1',
      title: 'Unrelated',
      publicToken: 'tok',
      linkEnabled: true,
      status: 'active',
      kind: 'interview',
    };
    api.listEventTypes.mockResolvedValue([
      { ...type, jobCompany: 'Other Corp' },
      { ...type, applicationId: 'someone-else' },
      { ...type, jobId: 'job-2', jobTitle: applicant.jobTitle },
      { ...type, jobTitle: 'Different role' },
      { ...type, status: 'archived' },
      { ...type, publicToken: '' },
    ]);
    renderDrawer();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule interview' }));
    const scheduler = await screen.findByRole('link', { name: 'Open Scheduler' });
    expect(scheduler.getAttribute('href')).toBe('/jobs/pipeline/scheduler');
    expect(scheduler.getAttribute('target')).toBe('_blank');
    expect(screen.queryByRole('button', { name: /Copy booking link/ })).toBeNull();
  });

  it('keeps scheduling links out of the interview room flow when access is closed', async () => {
    api.gate.scheduling = false;
    renderDrawer();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule interview' }));
    expect(screen.getByRole('button', { name: 'Create room and notify' })).toBeTruthy();
    expect(api.listEventTypes).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: 'Open Scheduler' })).toBeNull();
  });

  it('offers a retry after a booking request fails and copies the exact role link', async () => {
    const type = { title: 'Interview', linkEnabled: true, status: 'active', kind: 'interview' };
    api.listEventTypes.mockResolvedValueOnce(null).mockResolvedValue([
      { ...type, id: 'generic', publicToken: 'general' },
      { ...type, id: 'role', publicToken: 'specific', jobId: applicant.jobId },
    ]);
    renderDrawer();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule interview' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Copy booking link' }));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
    expect(api.copyText).toHaveBeenCalledWith('https://linearbits.test/book/specific');
  });

  it('says why a room could not be created and keeps the form', async () => {
    api.createInterviewSession.mockResolvedValue({
      ok: false,
      status: 402,
      error: 'You have used your 1 new boards.',
    });
    renderDrawer();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule interview' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create room and notify' }));

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/You have used your 1 new boards/)).toBeTruthy();
    expect(api.createInterview).not.toHaveBeenCalled();
  });

  it('keeps the room an interview is being saved into when the form is cancelled', async () => {
    let finish: () => void = () => {};
    api.createInterview.mockImplementation(
      (_org: string, _id: string, input: Record<string, string>) =>
        new Promise((resolve) => {
          finish = () =>
            resolve({
              id: 'interview-1',
              organizationId: 'org-1',
              submissionId: 'sub-1',
              createdByProfileId: 'p1',
              status: 'scheduled',
              createdAt: '2026-11-10T00:00:00Z',
              updatedAt: '2026-11-10T00:00:00Z',
              ...input,
            });
        }),
    );
    renderDrawer();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule interview' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create room and notify' }));
    await waitFor(() => expect(api.createInterview).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    finish();
    await waitFor(() => expect(api.listInterviews).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(api.deleteInterviewSession).not.toHaveBeenCalled();
  });

  it('removes the new Interview Room when the server refuses the interview', async () => {
    api.createInterview.mockRejectedValue(
      new EmployerApiError('Choose a start time in the future.', 400),
    );
    const props = renderDrawer();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule interview' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create room and notify' }));

    expect(await screen.findByText('Choose a start time in the future.')).toBeTruthy();
    expect(api.deleteInterviewSession).toHaveBeenCalledWith('board-1');
    // A refusal is certain, so there is no need to look for a saved interview.
    expect(api.listInterviews).toHaveBeenCalledTimes(1);
    expect(props.onApplicantChange).not.toHaveBeenCalled();
  });

  it('keeps the room when a lost response turns out to have saved the interview', async () => {
    let saved = false;
    api.listInterviews.mockImplementation(async () =>
      saved
        ? [
            {
              id: 'interview-7',
              organizationId: 'org-1',
              submissionId: 'sub-1',
              createdByProfileId: 'p1',
              startsAt: '2099-01-01T10:00:00Z',
              endsAt: '2099-01-01T11:00:00Z',
              timezone: 'UTC',
              status: 'scheduled',
              meetingUrl: (api.createInterview.mock.calls[0]![2] as { meetingUrl: string })
                .meetingUrl,
              createdAt: '',
              updatedAt: '',
            },
          ]
        : [],
    );
    api.createInterview.mockImplementation(async () => {
      saved = true;
      throw new EmployerApiError('Check your connection and try again.', 0);
    });
    renderDrawer();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule interview' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create room and notify' }));

    expect(await screen.findByRole('link', { name: /Open Interview Room/ })).toBeTruthy();
    expect(api.deleteInterviewSession).not.toHaveBeenCalled();
  });

  it('removes the room after a lost response when no interview was saved', async () => {
    api.createInterview.mockRejectedValue(
      new EmployerApiError('Check your connection and try again.', 0),
    );
    renderDrawer();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule interview' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create room and notify' }));

    expect(await screen.findByText('Check your connection and try again.')).toBeTruthy();
    await waitFor(() => expect(api.deleteInterviewSession).toHaveBeenCalledWith('board-1'));
    expect(api.listInterviews).toHaveBeenCalledTimes(2);
  });

  it('reuses the room on retry when it could not tell whether the save landed', async () => {
    let loads = 0;
    api.listInterviews.mockImplementation(async () => {
      loads += 1;
      if (loads > 1) throw new EmployerApiError('Check your connection and try again.', 0);
      return [];
    });
    api.createInterview.mockRejectedValueOnce(
      new EmployerApiError('Check your connection and try again.', 0),
    );
    renderDrawer();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule interview' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create room and notify' }));
    expect(await screen.findByText('Check your connection and try again.')).toBeTruthy();
    expect(api.deleteInterviewSession).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Create room and notify' }));
    expect(await screen.findByRole('link', { name: /Open Interview Room/ })).toBeTruthy();
    expect(api.createInterviewSession).toHaveBeenCalledTimes(1);
    expect(api.createInterview).toHaveBeenCalledTimes(2);
    expect(api.deleteInterviewSession).not.toHaveBeenCalled();
  });

  it('cleans up a room it could not settle when the form was cancelled mid-save', async () => {
    let loads = 0;
    api.listInterviews.mockImplementation(async () => {
      loads += 1;
      if (loads === 2) throw new EmployerApiError('Check your connection and try again.', 0);
      return [];
    });
    let fail: () => void = () => {};
    api.createInterview.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          fail = () => reject(new EmployerApiError('Check your connection and try again.', 0));
        }),
    );
    renderDrawer();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule interview' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create room and notify' }));
    await waitFor(() => expect(api.createInterview).toHaveBeenCalledTimes(1));

    // The room is in use while the save is out, so Cancel leaves it to the save.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.deleteInterviewSession).not.toHaveBeenCalled();

    // The save fails and its own check cannot tell whether it landed: the
    // discard Cancel asked for runs now, checks again and removes the room.
    fail();
    await waitFor(() => expect(api.deleteInterviewSession).toHaveBeenCalledWith('board-1'));
    expect(api.listInterviews).toHaveBeenCalledTimes(3);
  });

  it('cleans up a room it could not settle when the scheduler is cancelled', async () => {
    let loads = 0;
    api.listInterviews.mockImplementation(async () => {
      loads += 1;
      if (loads === 2) throw new EmployerApiError('Check your connection and try again.', 0);
      return [];
    });
    api.createInterview.mockRejectedValue(
      new EmployerApiError('Check your connection and try again.', 0),
    );
    renderDrawer();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule interview' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create room and notify' }));
    expect(await screen.findByText('Check your connection and try again.')).toBeTruthy();
    expect(api.deleteInterviewSession).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(api.deleteInterviewSession).toHaveBeenCalledWith('board-1'));
  });

  it('copies a plain-text candidate brief for the hiring team', async () => {
    const later = new Date(Date.now() + 86_400_000).toISOString();
    api.getApplicant.mockResolvedValue({
      ...applicant,
      candidatePhone: '+1 555 0100',
      assigneeProfileId: 'p2',
      submittedResume: { filename: 'ada.pdf' },
      answers: [
        { question: 'Notice period?', answer: '  Two weeks ' },
        { question: 'Skipped?', answer: '' },
      ],
    });
    api.listInterviews.mockResolvedValue([
      {
        id: 'past',
        organizationId: 'org-1',
        submissionId: 'sub-1',
        createdByProfileId: 'p1',
        startsAt: '2026-01-01T15:00:00Z',
        endsAt: '2026-01-01T16:00:00Z',
        timezone: 'UTC',
        status: 'completed',
        createdAt: '',
        updatedAt: '',
      },
      {
        id: 'next',
        organizationId: 'org-1',
        submissionId: 'sub-1',
        createdByProfileId: 'p1',
        startsAt: later,
        endsAt: later,
        timezone: 'UTC',
        status: 'scheduled',
        createdAt: '',
        updatedAt: '',
      },
    ]);
    renderDrawer({
      members: [
        {
          id: 'm2',
          profileId: 'p2',
          displayName: 'Grace Hopper',
          role: 'recruiter',
        } as Parameters<typeof CandidateDetailDrawer>[0]['members'][number],
      ],
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Copy summary' }));
    expect(await screen.findByRole('button', { name: 'Summary copied' })).toBeTruthy();
    const text = api.copyText.mock.calls[0]![0] as string;
    expect(text.split('\n')).toEqual([
      'Ada Lovelace · Senior Backend Engineer',
      'Stage: Screening',
      expect.stringMatching(/^Applied: (Oct 31|Nov 1)(, \d{4})?$/),
      'Owner: Grace Hopper',
      'Email: ada@example.test',
      'Phone: +1 555 0100',
      expect.stringMatching(/^Next interview: /),
      'Résumé: ada.pdf',
      '',
      'Screening answers:',
      '- Notice period?: Two weeks',
    ]);
  });

  it('shows the answers as worded when the candidate applied and says the questions changed', async () => {
    api.getApplicant.mockResolvedValue({
      ...applicant,
      answers: [{ question: 'Do you require visa sponsorship?', answer: 'Yes' }],
      answersQuestionsChanged: true,
    });
    renderDrawer();
    expect(await screen.findByText('Do you require visa sponsorship?')).toBeTruthy();
    expect(screen.getByText(/This role’s questions have changed since/)).toBeTruthy();
  });

  it('says so when the summary cannot be copied', async () => {
    api.copyText.mockResolvedValue(false);
    renderDrawer();
    fireEvent.click(await screen.findByRole('button', { name: 'Copy summary' }));
    expect(await screen.findByText(/Could not copy the summary/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy summary' })).toBeTruthy();
  });

  it('messages the candidate in the shared inbox thread for this application', async () => {
    api.listThreads.mockResolvedValue({
      items: [
        {
          id: 'thread-other',
          applicantId: 'sub-9',
          subject: 'Other',
          unreadCount: 0,
          lastMessageAt: '',
        },
        {
          id: 'thread-1',
          applicantId: 'sub-1',
          subject: 'Application',
          unreadCount: 0,
          lastMessageAt: '',
        },
      ],
      total: 2,
      limit: 50,
      offset: 0,
      unreadTotal: 0,
    });
    const onOpenConversation = vi.fn();
    renderDrawer({ onOpenConversation });
    fireEvent.click(await screen.findByRole('button', { name: 'Message' }));
    await waitFor(() => expect(onOpenConversation).toHaveBeenCalledWith('thread-1'));
    expect(api.listThreads).toHaveBeenCalledWith('org-1', { q: 'ada@example.test', limit: 50 });
    // Email stays available as the secondary route.
    expect(screen.getByRole('link', { name: 'Email' }).getAttribute('href')).toBe(
      'mailto:ada@example.test',
    );
  });

  it('shows a finished interview as a status instead of a select that would reopen it', async () => {
    api.listInterviews.mockResolvedValue([
      {
        id: 'interview-9',
        organizationId: 'org-1',
        submissionId: 'sub-1',
        startsAt: '2026-11-20T15:00:00Z',
        endsAt: '2026-11-20T16:00:00Z',
        timezone: 'UTC',
        status: 'completed',
        meetingUrl: '',
      },
    ]);
    renderDrawer();
    expect(await screen.findByText('completed')).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: /Status for the interview/ })).toBeNull();
  });
});
