/** @vitest-environment happy-dom */
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';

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

import { useHubProductData } from './useHubProductData';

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
