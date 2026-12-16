/** @vitest-environment happy-dom */
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { notifyApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { formatInterviewCountdown, useNextJobsInterviewState } from './learnInterviewBridge';

const api = vi.hoisted(() => ({
  fetchApplicationsPage: vi.fn(),
  events: [
    {
      id: 'ev-1',
      applicationId: 'app-150',
      title: 'System design round',
      startsAt: new Date(Date.now() + 90 * 60 * 1000).toISOString(),
      location: 'Google Meet',
      status: 'scheduled',
    },
  ],
}));

vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({
  fetchApplicationsPage: api.fetchApplicationsPage,
}));

vi.mock('./interviewEventsStore', () => ({
  useInterviewEvents: () => ({ events: api.events }),
}));

describe('formatInterviewCountdown & useNextJobsInterviewState', () => {
  beforeEach(() => {
    api.fetchApplicationsPage.mockReset();
  });

  it('formats countdown windows cleanly across minutes, hours, and days', () => {
    const base = new Date('2026-12-16T12:00:00Z');
    expect(formatInterviewCountdown('2026-12-16T12:45:00Z', base)).toBe('In 45 min');
    expect(formatInterviewCountdown('2026-12-16T13:00:00Z', base)).toBe('In 1 hour');
    expect(formatInterviewCountdown('2026-12-16T15:00:00Z', base)).toBe('In 3 hours');
    expect(formatInterviewCountdown('2026-12-17T12:00:00Z', base)).toBe('Tomorrow');
    expect(formatInterviewCountdown('2026-12-18T12:00:00Z', base)).toBe('In 2 days');
    expect(formatInterviewCountdown('2026-12-16T11:00:00Z', base)).toBe('');
  });

  it('paginates interviewing applications beyond 100 rows, surfaces errors with retry, and reloads on change events', async () => {
    const firstPage = Array.from({ length: 100 }, (_, i) => ({
      id: `app-${i}`,
      jobCompany: `Company ${i}`,
      status: 'interviewing',
    }));
    api.fetchApplicationsPage
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        applications: firstPage,
        total: 101,
        limit: 100,
        offset: 0,
      })
      .mockResolvedValueOnce({
        applications: [{ id: 'app-150', jobCompany: 'Stripe', status: 'interviewing' }],
        total: 101,
        limit: 100,
        offset: 100,
      })
      .mockResolvedValueOnce({
        applications: [{ id: 'app-150', jobCompany: 'Anthropic', status: 'interviewing' }],
        total: 1,
        limit: 100,
        offset: 0,
      });

    const { result } = renderHook(() => useNextJobsInterviewState());
    await waitFor(() => expect(result.current.error).toBe('Could not load interview details.'));
    expect(result.current.loading).toBe(false);

    act(() => result.current.retry());
    await waitFor(() => expect(result.current.interview?.companyName).toBe('Stripe'));
    expect(result.current.interview?.location).toBe('Google Meet');
    expect(result.current.error).toBeNull();

    act(() => notifyApplicationsChanged());
    await waitFor(() => expect(result.current.interview?.companyName).toBe('Anthropic'));
  });
});
