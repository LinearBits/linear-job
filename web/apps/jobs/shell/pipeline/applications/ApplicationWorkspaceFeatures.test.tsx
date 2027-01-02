/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasUnsavedEdits } from '@jobs/hooks/useUnsavedEdits';
import { ApplicationDetailFeatures } from './ApplicationWorkspaceFeatures';

const api = vi.hoisted(() => ({
  addApplicationReminder: vi.fn(),
  addApplicationTimelineEvent: vi.fn(),
  completeApplicationReminder: vi.fn(),
  createInterviewPrepNote: vi.fn(),
  deleteInterviewPrepNote: vi.fn(),
  updateInterviewPrepNote: vi.fn(),
  getAnalyticsFunnel: vi.fn(),
  getPipelineNudges: vi.fn(),
  listApplicationReminders: vi.fn(),
  listApplicationTimeline: vi.fn(),
  listInterviewPrepNotes: vi.fn(),
}));

vi.mock('@jobs/shell/jobs/data/featuresApi', () => api);

describe('ApplicationDetailFeatures', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listApplicationTimeline.mockResolvedValue([
      {
        id: 'e1',
        applicationId: 'a1',
        kind: 'stage_change',
        fromStatus: 'applied',
        toStatus: 'interviewing',
        note: '',
        createdAt: '2026-11-01T00:00:00Z',
      },
    ]);
    api.listApplicationReminders.mockResolvedValue([
      {
        id: 'r1',
        applicationId: 'a1',
        kind: 'reminder',
        note: 'Ping the recruiter',
        dueAt: '2020-01-02T12:00:00Z',
        createdAt: '2020-01-01T00:00:00Z',
      },
    ]);
    api.listInterviewPrepNotes.mockResolvedValue([
      {
        id: 'p1',
        applicationId: 'a1',
        roundName: 'Loop',
        roundType: 'system_design',
        interviewers: '',
        questionsAsked: '',
        notes: 'Bring the cache design',
        outcome: 'upcoming',
      },
    ]);
    api.addApplicationTimelineEvent.mockResolvedValue({ ok: true });
    api.deleteInterviewPrepNote.mockResolvedValue({ ok: false, error: 'Server error' });
  });
  afterEach(() => cleanup());

  it('names round types and outcomes, and flags an overdue reminder', async () => {
    render(
      <ApplicationDetailFeatures applicationId="a1" status="interviewing" signedIn canWrite />,
    );
    expect(await screen.findByText(/Loop \(System design\) · Upcoming/)).toBeTruthy();
    expect(screen.getByText(/Overdue · was due/)).toBeTruthy();
    // Stage history lives in the sheet's one Timeline, not a second list here.
    expect(screen.queryByText(/Stage history/)).toBeNull();
    expect(api.listApplicationTimeline).not.toHaveBeenCalled();
  });

  it('keeps the round form behind a button until the role is interviewing', async () => {
    api.listInterviewPrepNotes.mockResolvedValue([]);
    const view = render(
      <ApplicationDetailFeatures applicationId="a1" status="applied" signedIn canWrite />,
    );
    expect(await screen.findByText(/Plan each round/)).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Round name' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add a round' }));
    expect(screen.getByRole('textbox', { name: 'Round name' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox', { name: 'Round name' })).toBeNull();

    view.rerender(
      <ApplicationDetailFeatures applicationId="a1" status="interviewing" signedIn canWrite />,
    );
    expect(screen.getByRole('textbox', { name: 'Round name' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add a round' })).toBeNull();
    await waitFor(() => expect(api.listInterviewPrepNotes).toHaveBeenCalledTimes(2));
  });

  it('forgets a round that was started and canceled', async () => {
    render(<ApplicationDetailFeatures applicationId="a1" status="applied" signedIn canWrite />);
    await screen.findByText(/Loop/);
    const name = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Round name' });
    fireEvent.click(screen.getByRole('button', { name: 'Add a round' }));
    fireEvent.change(name(), { target: { value: 'Onsite' } });
    fireEvent.change(screen.getByLabelText('Questions asked or topics'), {
      target: { value: 'Caching' },
    });
    fireEvent.change(screen.getByLabelText('Prep plan or debrief'), {
      target: { value: 'Review the cache design' },
    });
    expect(hasUnsavedEdits()).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(hasUnsavedEdits()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Add a round' }));
    expect(name().value).toBe('');
  });

  it('fills a round and a reminder from ready values, and invents no rating', async () => {
    api.listInterviewPrepNotes.mockResolvedValue([]);
    render(<ApplicationDetailFeatures applicationId="a1" status="applied" signedIn canWrite />);
    await screen.findByText(/Plan each round/);
    fireEvent.click(screen.getByRole('button', { name: 'Add a round' }));
    const rounds = within(screen.getByRole('group', { name: 'Common rounds' }));
    const [round] = rounds.getAllByRole('button');
    fireEvent.click(round!);
    expect((screen.getByLabelText('Round name') as HTMLInputElement).value).toBe(
      round!.textContent,
    );
    expect((screen.getByLabelText('Confidence rating') as HTMLSelectElement).value).toBe('');

    const reminders = within(screen.getByRole('group', { name: 'Common reminders' }));
    const [first, second] = reminders.getAllByRole('button');
    const due = document.querySelector<HTMLInputElement>('input[type="date"]')!;
    fireEvent.click(first!);
    expect(due.value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    fireEvent.change(due, { target: { value: '2027-05-04' } });
    fireEvent.click(second!);
    expect(due.value).toBe('2027-05-04');
  });

  it('asks before deleting a debrief and says when the delete fails', async () => {
    const original = window.confirm;
    window.confirm = vi.fn(() => true);
    try {
      render(<ApplicationDetailFeatures applicationId="a1" status="applied" signedIn canWrite />);
      fireEvent.click(await screen.findByRole('button', { name: 'Delete Loop' }));
      expect(window.confirm).toHaveBeenCalled();
      expect(await screen.findByRole('alert')).toBeTruthy();
      expect(screen.getByRole('alert').textContent).toBe('Server error');
    } finally {
      window.confirm = original;
    }
  });

  it('edits a saved debrief in place and reloads the list', async () => {
    api.updateInterviewPrepNote.mockResolvedValue({ ok: true });
    render(<ApplicationDetailFeatures applicationId="a1" status="applied" signedIn canWrite />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Loop' }));

    const form = screen.getByRole('form', { name: 'Edit Loop debrief' });
    expect(
      (screen.getByRole('textbox', { name: 'Edit prep plan or debrief' }) as HTMLTextAreaElement)
        .value,
    ).toBe('Bring the cache design');
    expect(
      (screen.getByRole('combobox', { name: 'Edit confidence rating' }) as HTMLSelectElement).value,
    ).toBe('');
    fireEvent.change(screen.getByRole('combobox', { name: 'Edit round outcome' }), {
      target: { value: 'passed' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Edit confidence rating' }), {
      target: { value: '5' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Edit prep plan or debrief' }), {
      target: { value: 'Went well; follow up on sharding' },
    });
    api.listInterviewPrepNotes.mockClear();
    fireEvent.submit(form);

    await waitFor(() =>
      expect(api.updateInterviewPrepNote).toHaveBeenCalledWith('p1', {
        roundName: 'Loop',
        roundType: 'system_design',
        outcome: 'passed',
        questionsAsked: '',
        notes: 'Went well; follow up on sharding',
        rating: 5,
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('form', { name: 'Edit Loop debrief' })).toBeNull(),
    );
    expect(api.listInterviewPrepNotes).toHaveBeenCalled();
  });

  it('rejects a skipped local hour but allows a past debrief', async () => {
    vi.stubEnv('TZ', 'America/Chicago');
    try {
      render(<ApplicationDetailFeatures applicationId="a1" status="applied" signedIn canWrite />);
      fireEvent.click(await screen.findByRole('button', { name: 'Add a round' }));
      fireEvent.change(screen.getByLabelText('Round name'), { target: { value: 'Phone' } });
      const time = screen.getByLabelText('Scheduled time');
      const save = screen.getByRole('button', { name: 'Save round' });
      fireEvent.change(time, { target: { value: '2024-03-10T02:30' } });
      fireEvent.click(save);
      expect(screen.getByText(/doesn’t exist in your time zone/)).toBeTruthy();
      expect(api.createInterviewPrepNote).not.toHaveBeenCalled();
      api.createInterviewPrepNote.mockResolvedValueOnce({ ok: true });
      fireEvent.change(time, { target: { value: '2024-03-10T03:30' } });
      fireEvent.click(save);
      await waitFor(() =>
        expect(api.createInterviewPrepNote).toHaveBeenCalledWith(
          'a1',
          expect.objectContaining({ scheduledAt: '2024-03-10T08:30:00.000Z' }),
        ),
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('clears a scheduled interview time by sending scheduledAt: null', async () => {
    api.listInterviewPrepNotes.mockResolvedValueOnce([
      {
        id: 'p1',
        applicationId: 'a1',
        roundName: 'Loop',
        roundType: 'system_design',
        scheduledAt: '2027-02-01T15:30:00Z',
        interviewers: '',
        questionsAsked: '',
        notes: 'Bring the cache design',
        outcome: 'upcoming',
      },
    ]);
    api.updateInterviewPrepNote.mockResolvedValueOnce({ ok: true });
    render(<ApplicationDetailFeatures applicationId="a1" status="applied" signedIn canWrite />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Loop' }));
    const dateInput = screen.getByLabelText('Edit scheduled time') as HTMLInputElement;
    expect(dateInput.value).not.toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Clear date' }));
    expect(dateInput.value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(api.updateInterviewPrepNote).toHaveBeenCalledWith('p1', {
        roundName: 'Loop',
        roundType: 'system_design',
        outcome: 'upcoming',
        questionsAsked: '',
        notes: 'Bring the cache design',
        scheduledAt: null,
      }),
    );
  });

  it('keeps the debrief editor open when the update fails, and hides edit when read-only', async () => {
    api.updateInterviewPrepNote.mockResolvedValue({ ok: false, error: 'invalid outcome' });
    const view = render(
      <ApplicationDetailFeatures applicationId="a1" status="applied" signedIn canWrite />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Loop' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('invalid outcome');
    expect(screen.getByRole('form', { name: 'Edit Loop debrief' })).toBeTruthy();

    view.unmount();
    render(
      <ApplicationDetailFeatures applicationId="a1" status="applied" signedIn canWrite={false} />,
    );
    await screen.findByText(/Loop \(System design\)/);
    expect(screen.queryByRole('button', { name: 'Edit Loop' })).toBeNull();
  });

  it('says when the lists fail to load instead of opening an empty round form, and retries', async () => {
    api.listInterviewPrepNotes.mockRejectedValueOnce(new Error('offline'));
    render(
      <ApplicationDetailFeatures applicationId="a1" status="interviewing" signedIn canWrite />,
    );
    expect((await screen.findByRole('alert')).textContent).toContain('Could not load every');
    expect(screen.queryByLabelText('Round name')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(/Loop \(/)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('drops a slow answer for the role that was open before', async () => {
    let finish: (rows: unknown[]) => void = () => {};
    api.listApplicationReminders.mockImplementationOnce(
      () => new Promise((resolve) => (finish = resolve)),
    );
    const { rerender } = render(
      <ApplicationDetailFeatures applicationId="old" status="applied" signedIn canWrite />,
    );
    rerender(<ApplicationDetailFeatures applicationId="a1" status="applied" signedIn canWrite />);
    await screen.findByText('Ping the recruiter');
    finish([{ id: 'r9', applicationId: 'old', kind: 'reminder', note: 'Old role note' }]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByText('Old role note')).toBeNull();
  });
});
