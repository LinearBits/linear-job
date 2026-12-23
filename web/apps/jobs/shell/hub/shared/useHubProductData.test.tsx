/** @vitest-environment happy-dom */
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  matchJobs,
  type Application,
  type JobSummary,
  type MatchMap,
} from '@jobs/shell/jobs/data/jobsApi';

vi.mock('@jobs/hooks/useGuestMigrationRefresh', () => ({ useGuestMigrationRefresh: vi.fn() }));
vi.mock('@jobs/platform/api/platformClient', () => ({ platformFetchResult: vi.fn() }));
vi.mock('@jobs/shell/resumes/data/resumesApi', () => ({ listResumesResult: vi.fn() }));
vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({
  listApplicationsForJobs: vi.fn(),
  matchJobs: vi.fn(),
}));
vi.mock('../resume-lab/hubActiveResumeStore', () => ({ useHubActiveResume: () => null }));
vi.mock('@jobs/store/guestPersistence', () => ({
  listGuestApplicationsAsApi: () => [],
  listGuestResumeSummaries: () => [],
}));

import { platformFetchResult } from '@jobs/platform/api/platformClient';
import { listResumesResult } from '@jobs/shell/resumes/data/resumesApi';
import { useHubJobMatches, useHubProductData } from './useHubProductData';

describe('useHubProductData.upsertApplication', () => {
  it('ignores an answer without an application, as a pending email apply sends (W2)', () => {
    const { result } = renderHook(() =>
      useHubProductData({
        signedIn: true,
        userId: 'u1',
        resumeOwnerKey: 'u1',
        needsApps: false,
        needsResumes: false,
      }),
    );
    const row = { id: 'a1', jobId: 'j1', status: 'saved' } as Application;
    act(() => result.current.upsertApplication(row));
    expect(() =>
      act(() => result.current.upsertApplication(undefined as unknown as Application)),
    ).not.toThrow();
    act(() => result.current.upsertApplication({ ...row, status: 'applied' }));
    expect(result.current.applications).toEqual([{ ...row, status: 'applied' }]);
  });
});

it('uses a new server score when a previously matched role returns', () => {
  const { result, rerender } = renderHook(
    (jobs: JobSummary[]) => useHubJobMatches({ jobs, matchedResumeId: 'r1', needsMatch: true }),
    { initialProps: [{ id: 'j1', matchScore: 86 }] as JobSummary[] },
  );
  expect(result.current.matches.j1?.score).toBe(86);
  rerender([{ id: 'j1', matchScore: 55 }] as JobSummary[]);
  expect(result.current.matches.j1?.score).toBe(55);
});

it('ignores a late fallback score across an empty page and a résumé change', async () => {
  let finish!: (matches: MatchMap) => void;
  vi.mocked(matchJobs).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const { result, rerender } = renderHook(
    ({ resumeId, jobs }: { resumeId: string; jobs: JobSummary[] }) =>
      useHubJobMatches({ jobs, matchedResumeId: resumeId, needsMatch: true }),
    { initialProps: { resumeId: 'first', jobs: [{ id: 'job' }] as JobSummary[] } },
  );
  expect(result.current.matchPending).toBe(true);
  rerender({ resumeId: 'second', jobs: [] });
  rerender({ resumeId: 'second', jobs: [{ id: 'job', matchScore: 73 }] as JobSummary[] });
  await act(async () => finish({ job: { score: 99, matchedSkills: [], missingSkills: [] } }));
  expect(result.current.matches.job?.score).toBe(73);
  expect(result.current.matchPending).toBe(false);
  expect(matchJobs).toHaveBeenCalledTimes(1);
});

it('keeps a role saved here when the résumés start loading', async () => {
  vi.mocked(platformFetchResult).mockResolvedValue({
    ok: true,
    data: { applications: [], total: 0 },
  } as never);
  vi.mocked(listResumesResult).mockResolvedValue({ ok: true, data: [] } as never);
  const { result, rerender } = renderHook(
    ({ needsResumes }) =>
      useHubProductData({
        signedIn: true,
        userId: 'u2',
        resumeOwnerKey: 'u2',
        needsApps: true,
        needsResumes,
      }),
    { initialProps: { needsResumes: false } },
  );
  await waitFor(() => expect(result.current.applicationsLoading).toBe(false));
  act(() =>
    result.current.upsertApplication({ id: 'a1', jobId: 'j1', status: 'saved' } as Application),
  );
  rerender({ needsResumes: true });
  await waitFor(() => expect(result.current.resumesLoaded).toBe(true));
  expect(result.current.applications.map((app) => app.id)).toEqual(['a1']);
});
