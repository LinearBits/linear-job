/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';

const api = vi.hoisted(() => ({
  listApplicationTimeline: vi.fn(),
  addApplicationTimelineEvent: vi.fn(),
  listFollowUps: vi.fn(),
}));

vi.mock('@jobs/shell/jobs/data/featuresApi', () => ({
  listApplicationTimeline: api.listApplicationTimeline,
  addApplicationTimelineEvent: api.addApplicationTimelineEvent,
}));
vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({ listFollowUps: api.listFollowUps }));

import { ApplicationTimeline, stageNoteDetail, timelineEntries } from './ApplicationTimeline';

const app: Application = {
  id: 'a1',
  jobId: 'job-1',
  status: 'interviewing',
  notes: '',
  resumeId: null,
  resumeVariantId: null,
  jobTitle: 'Backend Engineer',
  jobCompany: 'Acme',
  job: null,
  appliedAt: '2026-11-02T10:00:00Z',
  createdAt: '2026-11-01T10:00:00Z',
  updatedAt: '2026-11-05T10:00:00Z',
};

const events = [
  {
    id: 'e1',
    applicationId: 'a1',
    kind: 'stage_change' as const,
    fromStatus: '',
    toStatus: 'saved',
    note: 'Tracked job (saved)',
    createdAt: '2026-11-01T10:00:00Z',
  },
  {
    id: 'e2',
    applicationId: 'a1',
    kind: 'stage_change' as const,
    fromStatus: 'applied',
    toStatus: 'no_response',
    note: 'Stage moved to no_response',
    createdAt: '2026-11-03T10:00:00Z',
  },
  {
    id: 'e3',
    applicationId: 'a1',
    kind: 'stage_change' as const,
    fromStatus: 'no_response',
    toStatus: 'interviewing',
    note: 'Recruiter message received: interview',
    createdAt: '2026-11-05T10:00:00Z',
  },
  {
    id: 'r1',
    applicationId: 'a1',
    kind: 'reminder' as const,
    note: 'Ping the recruiter',
    createdAt: '2026-11-04T10:00:00Z',
  },
];

describe('ApplicationTimeline', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listApplicationTimeline.mockResolvedValue(events);
    api.listFollowUps.mockResolvedValue([]);
    api.addApplicationTimelineEvent.mockResolvedValue({ ok: true });
  });
  afterEach(() => cleanup());

  it('tells the stage history in stage names, never stored keys', () => {
    const entries = timelineEntries(app, [], events);
    // The applied move itself was not logged, so the row's applied date fills it in.
    expect(entries.map((entry) => entry.label)).toEqual([
      'Moved to Interviewing',
      'Moved to No response',
      'Applied',
      'Tracked as Saved',
    ]);
    // A note that only restates the move is dropped; a real one stays.
    expect(entries[1]!.detail).toBe('From Applied');
    expect(entries[2]!.at).toBe(app.appliedAt);
    expect(entries[0]!.detail).toBe('From No response · Recruiter message received: interview');
    expect(JSON.stringify(entries)).not.toMatch(/no_response|Tracked job/);
  });

  it('drops only the part of a stage note that restates the move', () => {
    // Notes the server writes now, and the older raw-key ones still stored.
    expect(stageNoteDetail('Tracked as Saved')).toBe('');
    expect(stageNoteDetail('Moved to No response')).toBe('');
    expect(stageNoteDetail('Updated stage to applied')).toBe('');
    expect(stageNoteDetail('Tracked as Saved from review')).toBe('From review');
    expect(stageNoteDetail('Tracked job (saved) from review')).toBe('From review');
    // A note that only starts like a move is the person's own words.
    expect(stageNoteDetail('Moved to Seattle team after the call')).toBe(
      'Moved to Seattle team after the call',
    );
    expect(stageNoteDetail('Recruiter message received: interview')).toBe(
      'Recruiter message received: interview',
    );

    const reviewed = timelineEntries(
      app,
      [],
      [{ ...events[0]!, note: 'Tracked as Saved from review' }],
    );
    const tracked = reviewed.find((entry) => entry.label === 'Tracked as Saved');
    expect(tracked?.detail).toBe('From review');
  });

  it('keeps the saved and applied dates of a role the lifecycle closed later', () => {
    const closed: Application = {
      ...app,
      status: 'no_response',
      updatedAt: '2027-01-02T10:00:00Z',
    };
    const lifecycle = [
      {
        id: 'e9',
        applicationId: 'a1',
        kind: 'stage_change' as const,
        fromStatus: 'applied',
        toStatus: 'no_response',
        note: 'Closed after 60 days without a meaningful reply or follow-up. This is not a rejection.',
        createdAt: '2027-01-02T10:00:00Z',
      },
    ];
    expect(timelineEntries(closed, [], lifecycle).map((entry) => entry.label)).toEqual([
      'Moved to No response',
      'Applied',
      'Saved',
    ]);
    // A stage the log does not explain is still named.
    const reopened: Application = {
      ...closed,
      status: 'applied',
      updatedAt: '2027-01-03T10:00:00Z',
    };
    expect(timelineEntries(reopened, [], lifecycle)[0]!.label).toBe('Now applied');
  });

  it('falls back to the dates the row records when no stage moves were logged', () => {
    expect(timelineEntries(app, [], []).map((entry) => entry.label)).toEqual([
      'Now interviewing',
      'Applied',
      'Saved',
    ]);
  });

  it('loads the history, logs an update, and reloads it', async () => {
    render(<ApplicationTimeline app={app} signedIn canWrite refreshKey={0} />);
    const list = await screen.findByRole('list', { name: 'Application timeline' });
    // Three logged moves, plus the applied date the log does not cover.
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(4));
    expect(api.listFollowUps).toHaveBeenCalledWith('a1', { requireFresh: true });

    fireEvent.change(screen.getByRole('textbox', { name: 'Timeline update' }), {
      target: { value: 'Called the recruiter' },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Log an update' }));
    await waitFor(() =>
      expect(api.addApplicationTimelineEvent).toHaveBeenCalledWith('a1', {
        kind: 'note',
        note: 'Called the recruiter',
      }),
    );
    await waitFor(() => expect(api.listApplicationTimeline).toHaveBeenCalledTimes(2));
    expect(
      (screen.getByRole('textbox', { name: 'Timeline update' }) as HTMLInputElement).value,
    ).toBe('');
  });

  it('keeps the typed update and says why when logging fails', async () => {
    api.addApplicationTimelineEvent.mockResolvedValue({ ok: false, error: 'Server error' });
    render(<ApplicationTimeline app={app} signedIn canWrite refreshKey={0} />);
    const field = await screen.findByRole('textbox', { name: 'Timeline update' });
    fireEvent.change(field, { target: { value: 'Sent a thank-you' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Log an update' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Server error');
    expect((field as HTMLInputElement).value).toBe('Sent a thank-you');
  });

  it('offers a retry when the history does not load, and hides logging for read-only viewers', async () => {
    api.listApplicationTimeline.mockRejectedValueOnce(new Error('offline'));
    render(<ApplicationTimeline app={app} signedIn canWrite={false} refreshKey={0} />);
    const alert = await screen.findByRole('alert');
    expect(screen.queryByRole('form', { name: 'Log an update' })).toBeNull();
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.getByText('Moved to Interviewing')).toBeTruthy();
  });
});
