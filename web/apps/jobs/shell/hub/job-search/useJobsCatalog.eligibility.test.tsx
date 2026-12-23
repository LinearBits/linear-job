// @vitest-environment happy-dom

import { notifyManager } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JobsPage } from '@jobs/shell/jobs/data/jobsApi';
import { EMPTY_JOBS_FILTER } from './jobsFilterConstants';
import { useJobsCatalog } from './useJobsCatalog';

const { getJobStatsMock, listJobsMock } = vi.hoisted(() => ({
  getJobStatsMock: vi.fn(),
  listJobsMock: vi.fn(),
}));

vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({
  getJobStats: getJobStatsMock,
  listJobs: listJobsMock,
}));

function render(resumeId: string | null = null) {
  return renderHook(() =>
    useJobsCatalog({
      enabled: true,
      country: '',
      initialFilter: EMPTY_JOBS_FILTER,
      matchedResumeId: resumeId,
      matchSelectionResolved: true,
    }),
  );
}

async function flush() {
  await act(async () => {
    vi.advanceTimersByTime(0);
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('useJobsCatalog eligibility and coverage', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    notifyManager.setScheduler((cb) => cb());
    listJobsMock.mockReset();
    getJobStatsMock.mockReset();
    getJobStatsMock.mockResolvedValue(null);
  });

  afterEach(() => {
    notifyManager.setScheduler((cb) => setTimeout(cb, 0));
    vi.useRealTimers();
  });

  it('leaves eligibility to the vault until the seeker chooses, then sends the choice', async () => {
    listJobsMock.mockResolvedValue({ jobs: [], total: 0, limit: 30, offset: 0 } satisfies JobsPage);
    const { result } = render();
    await flush();
    const first = listJobsMock.mock.calls[0]?.[0];
    expect(first).not.toHaveProperty('eligibleOnly');
    expect(first).not.toHaveProperty('excludeClearance');

    act(() => {
      result.current.updateFilter({
        ...result.current.filter,
        eligibleOnly: false,
        excludeClearance: true,
        payTransparency: 'disclosed',
        sponsorship: 'not_false',
      });
    });
    await flush();
    const latest = listJobsMock.mock.calls.at(-1)?.[0];
    expect(latest).toMatchObject({
      eligibleOnly: false,
      excludeClearance: true,
      payTransparency: 'disclosed',
      sponsorship: 'not_false',
    });
  });

  it('sends explicit off values over the vault defaults', async () => {
    listJobsMock.mockResolvedValue({ jobs: [], total: 0, limit: 30, offset: 0 } satisfies JobsPage);
    const { result } = render();
    await flush();
    act(() => {
      result.current.updateFilter({
        ...result.current.filter,
        excludeClearance: false,
        sponsorship: 'any',
      });
    });
    await flush();
    expect(listJobsMock.mock.calls.at(-1)?.[0]).toMatchObject({
      excludeClearance: false,
      sponsorship: 'any',
    });
  });

  it('exposes the applied eligibility and the first page match coverage', async () => {
    listJobsMock.mockResolvedValue({
      jobs: [],
      total: 0,
      limit: 30,
      offset: 0,
      eligibility: { available: true, applied: true, fromVault: true, excludeClearance: true },
      matchCoverage: { resumeId: 'r1', scored: 1200, total: 4800 },
    } satisfies JobsPage);
    const { result } = render('r1');
    await flush();
    expect(result.current.eligibility).toMatchObject({ applied: true, fromVault: true });
    expect(result.current.matchCoverage).toEqual({ resumeId: 'r1', scored: 1200, total: 4800 });
  });
});
