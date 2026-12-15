/**
 * @vitest-environment happy-dom
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FetchJobResult, JobSummary } from '@jobs/shell/jobs/data/jobsApi';

const mockFetchJob = vi.hoisted(() => vi.fn());
const mockGetApplicantProfile = vi.hoisted(() => vi.fn());

vi.mock('@jobs/shell/jobs/data/jobsApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/shell/jobs/data/jobsApi')>();
  return {
    ...actual,
    fetchJob: mockFetchJob,
  };
});

vi.mock('../auto-apply/autoApplyApi', () => ({
  getApplicantProfile: mockGetApplicantProfile,
}));

import { useJobDetailLoader } from './useJobDetailLoader';

function summary(id: string, title: string): JobSummary {
  return {
    id,
    companyId: `company-${id}`,
    companyName: 'Acme',
    companySlug: 'acme',
    source: 'greenhouse',
    title,
    location: 'Chicago',
    remote: false,
    department: 'Engineering',
    applyUrl: `https://example.com/${id}`,
    status: 'active',
    ghostScore: 10,
    firstSeenAt: '2026-07-01T00:00:00Z',
    lastSeenAt: '2026-07-02T00:00:00Z',
    lastChangedAt: '2026-07-02T00:00:00Z',
    companyLogoUrl: '',
  };
}

function detail(id: string, title: string) {
  return {
    ...summary(id, title),
    description: `${title} description`,
    contentHash: `hash-${id}`,
    events: [],
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

describe('useJobDetailLoader', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetApplicantProfile.mockResolvedValue(null);
  });

  it('keeps the summary fallback when the full posting is gone', async () => {
    mockFetchJob.mockResolvedValue({ ok: false, reason: 'not_found' });
    const fallback = summary('job-1', 'Backend Engineer');
    const { result } = renderHook(() =>
      useJobDetailLoader({
        jobId: fallback.id,
        summary: fallback,
        canWrite: false,
        guestSave: true,
      }),
    );

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.loadError).toBe('not_found');
    expect(result.current.job).toMatchObject({
      id: 'job-1',
      title: 'Backend Engineer',
      description: '',
    });
  });

  it('refreshes a same-job summary fallback without refetching', async () => {
    mockFetchJob.mockResolvedValue({ ok: false, reason: 'not_found' });
    const { result, rerender } = renderHook(
      ({ fallback }: { fallback: JobSummary }) =>
        useJobDetailLoader({
          jobId: fallback.id,
          summary: fallback,
          canWrite: false,
          guestSave: true,
        }),
      { initialProps: { fallback: summary('job-1', 'Backend Engineer') } },
    );

    await waitFor(() => expect(result.current.loading).toBe(false));
    rerender({ fallback: summary('job-1', 'Principal Backend Engineer') });

    await waitFor(() => expect(result.current.job?.title).toBe('Principal Backend Engineer'));
    expect(mockFetchJob).toHaveBeenCalledTimes(1);
  });

  it('drops a late response after the selected job changes', async () => {
    const first = deferred<FetchJobResult>();
    const second = deferred<FetchJobResult>();
    mockFetchJob.mockImplementation((jobId: string) =>
      jobId === 'job-1' ? first.promise : second.promise,
    );

    const { result, rerender } = renderHook(
      ({ jobId }) =>
        useJobDetailLoader({
          jobId,
          summary: summary(jobId, jobId === 'job-1' ? 'First role' : 'Second role'),
          canWrite: false,
          guestSave: true,
        }),
      { initialProps: { jobId: 'job-1' } },
    );

    rerender({ jobId: 'job-2' });
    await act(async () => {
      second.resolve({ ok: true, job: detail('job-2', 'Second role') });
      await second.promise;
    });
    await waitFor(() => expect(result.current.job?.id).toBe('job-2'));

    await act(async () => {
      first.resolve({ ok: true, job: detail('job-1', 'First role') });
      await first.promise;
    });
    expect(result.current.job?.id).toBe('job-2');
  });

  it('never loads or retains applicant data for a guest', async () => {
    mockFetchJob.mockResolvedValue({ ok: true, job: detail('job-1', 'Backend Engineer') });
    mockGetApplicantProfile.mockResolvedValue({ fullName: 'Private Candidate' });

    const { result } = renderHook(() =>
      useJobDetailLoader({
        jobId: 'job-1',
        summary: summary('job-1', 'Backend Engineer'),
        canWrite: true,
        guestSave: true,
      }),
    );

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mockGetApplicantProfile).not.toHaveBeenCalled();
    expect(result.current.applicantProfile).toBeNull();
  });
});
