/**
 * @vitest-environment happy-dom
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Application, JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import { JOB_COMPARE_LIMIT, useJobComparison } from './useJobComparison';

function job(id: string): JobSummary {
  return {
    id,
    companyId: `company-${id}`,
    companyName: 'Acme',
    companySlug: 'acme',
    source: 'greenhouse',
    title: `Role ${id}`,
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

function application(jobId: string): Application {
  return {
    id: `application-${jobId}`,
    jobId,
    status: 'saved',
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    kitReady: false,
    jobTitle: `Role ${jobId}`,
    jobCompany: 'Acme',
    job: job(jobId),
    appliedAt: null,
    createdAt: '2026-07-01T00:00:00Z',
    updatedAt: '2026-07-01T00:00:00Z',
  };
}

describe('useJobComparison', () => {
  it('caps comparison selection at four jobs', () => {
    const { result } = renderHook(() =>
      useJobComparison({ applicationsByJob: new Map(), onSave: vi.fn() }),
    );

    act(() => {
      for (let index = 1; index <= JOB_COMPARE_LIMIT + 1; index += 1) {
        result.current.toggleSelect(job(`job-${index}`));
      }
    });

    expect([...result.current.selected.keys()]).toEqual(['job-1', 'job-2', 'job-3', 'job-4']);
  });

  it('skips saved jobs and clears successful selections', async () => {
    const onSave = vi.fn().mockResolvedValue(null);
    const applications = new Map([['job-1', application('job-1')]]);
    const { result } = renderHook(() =>
      useJobComparison({ applicationsByJob: applications, onSave }),
    );
    act(() => {
      result.current.toggleSelect(job('job-1'));
      result.current.toggleSelect(job('job-2'));
    });

    await act(() => result.current.bulkSave());

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith('job-2');
    expect(result.current.selected.size).toBe(0);
  });

  it('retains only failed jobs after a partial bulk save', async () => {
    const onSave = vi.fn(async (jobId: string) => (jobId === 'job-2' ? 'Save failed' : null));
    const { result } = renderHook(() => useJobComparison({ applicationsByJob: new Map(), onSave }));
    act(() => {
      result.current.toggleSelect(job('job-1'));
      result.current.toggleSelect(job('job-2'));
      result.current.toggleSelect(job('job-3'));
    });

    await act(() => result.current.bulkSave());

    expect(onSave).toHaveBeenCalledTimes(3);
    expect([...result.current.selected.keys()]).toEqual(['job-2']);
    expect(result.current.bulkError).toBe('Save failed');
  });

  it('closes comparison when fewer than two jobs remain', async () => {
    const { result } = renderHook(() =>
      useJobComparison({ applicationsByJob: new Map(), onSave: vi.fn() }),
    );
    act(() => {
      result.current.toggleSelect(job('job-1'));
      result.current.toggleSelect(job('job-2'));
    });
    act(() => result.current.openCompare());
    expect(result.current.compareOpen).toBe(true);

    act(() => result.current.removeSelected('job-2'));
    await waitFor(() => expect(result.current.compareOpen).toBe(false));
  });
});
