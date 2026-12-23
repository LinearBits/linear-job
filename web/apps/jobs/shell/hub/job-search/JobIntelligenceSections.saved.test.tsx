/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import type { JobDetail } from '@jobs/lib/types/jobTypes';

const api = vi.hoisted(() => ({
  listJobSourceSightings: vi.fn().mockResolvedValue(null),
  getJobSignals: vi.fn().mockResolvedValue(null),
  getJobSponsorship: vi.fn().mockResolvedValue(null),
  listSimilarJobs: vi.fn().mockResolvedValue([]),
  getCompBenchmark: vi.fn().mockResolvedValue(null),
  runJobSkillGap: vi.fn(),
  listJobBookmarksPage: vi.fn(),
  listCompanyWatches: vi.fn(),
  listJobMutes: vi.fn(),
  upsertJobBookmark: vi.fn(),
  deleteJobBookmark: vi.fn(),
  upsertCompanyWatch: vi.fn(),
  deleteCompanyWatch: vi.fn(),
  upsertJobMute: vi.fn(),
  deleteJobMute: vi.fn(),
}));
vi.mock('@jobs/shell/jobs/data/featuresApi', () => api);

import { JobIntelligenceSections } from './JobIntelligenceSections';
import { resetSavedJobStateForTests } from './savedJobState';

function detail(id: string, companyId = `c-${id}`): JobDetail {
  return {
    id,
    companyId,
    companyName: 'Acme',
    companySlug: 'acme',
    companyLogoUrl: '',
    source: 'greenhouse',
    title: `Role ${id}`,
    location: 'Berlin',
    remote: false,
    department: 'Engineering',
    applyUrl: `https://example.com/${id}`,
    status: 'active',
    ghostScore: 10,
    firstSeenAt: '2026-11-01T00:00:00Z',
    lastSeenAt: '2026-11-10T00:00:00Z',
    lastChangedAt: '2026-11-10T00:00:00Z',
    contentHash: 'h',
    description: '',
    events: [],
  };
}

let runtime = createTestRuntime();

const view = (job: JobDetail, signedIn = true) => (
  <RuntimeProvider runtime={runtime}>
    <JobIntelligenceSections job={job} activeResumeId={null} signedIn={signedIn} />
  </RuntimeProvider>
);

beforeEach(() => {
  runtime = createTestRuntime();
  resetSavedJobStateForTests(runtime);
  api.listJobBookmarksPage.mockReset().mockResolvedValue([
    {
      id: 'b1',
      jobId: 'j1',
      collection: 'Shortlist',
      note: '',
      priority: 3,
      createdAt: '',
      updatedAt: '',
    },
  ]);
  api.listCompanyWatches.mockReset().mockResolvedValue([{ companyId: 'c-j1', active: true }]);
  api.listJobMutes
    .mockReset()
    .mockResolvedValue([{ id: 'm1', kind: 'job', targetId: 'j3', createdAt: '' }]);
});
afterEach(() => {
  cleanup();
  resetSavedJobStateForTests(runtime);
});

describe('JobIntelligenceSections saved marks', () => {
  it('shows the saved shortlist and watch state, and reopening roles reads the cache', async () => {
    const { rerender } = render(view(detail('j1')));
    expect(await screen.findByRole('button', { name: 'Shortlisted' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Watching Acme' })).toBeTruthy();

    await act(async () => rerender(view(detail('j2'))));
    expect(screen.getByRole('button', { name: 'Shortlist' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
    await act(async () => rerender(view(detail('j1'))));
    expect(screen.getByRole('button', { name: 'Shortlisted' })).toBeTruthy();
    expect(api.listJobBookmarksPage).toHaveBeenCalledTimes(1);
    expect(api.listCompanyWatches).toHaveBeenCalledTimes(1);
  });

  it('keeps a toggle when the role is opened again', async () => {
    api.upsertJobBookmark.mockResolvedValue({
      ok: true,
      data: {
        bookmark: { id: 'b2', jobId: 'j2', collection: 'Shortlist', note: '', priority: 3 },
      },
    });
    const { rerender } = render(view(detail('j2')));
    await waitFor(() => expect(api.listJobBookmarksPage).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: 'Shortlist' }));
    expect(await screen.findByRole('button', { name: 'Shortlisted' })).toBeTruthy();

    await act(async () => rerender(view(detail('j1'))));
    await act(async () => rerender(view(detail('j2'))));
    expect(screen.getByRole('button', { name: 'Shortlisted' })).toBeTruthy();

    api.deleteJobBookmark.mockResolvedValue({ ok: true, data: { deleted: true } });
    fireEvent.click(screen.getByRole('button', { name: 'Shortlisted' }));
    expect(await screen.findByRole('button', { name: 'Shortlist' })).toBeTruthy();
    expect(api.deleteJobBookmark).toHaveBeenCalledWith('j2');
  });

  it('shows a saved mute with Undo', async () => {
    api.deleteJobMute.mockResolvedValue({ ok: true, data: { deleted: true } });
    render(view(detail('j3')));
    expect(await screen.findByText('Muted in future searches')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.queryByText('Muted in future searches')).toBeNull());
    // Muting lives in the role's ⋯ menu again once the mute is undone.
    fireEvent.click(screen.getByRole('button', { name: 'More for this role' }));
    expect(await screen.findByRole('button', { name: /Mute role/ })).toBeTruthy();
    expect(api.deleteJobMute).toHaveBeenCalledWith('m1');
  });

  it('never reads saved marks for a guest', async () => {
    render(view(detail('j1'), false));
    await act(async () => {});
    expect(api.listJobBookmarksPage).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Shortlist/ })).toBeNull();
  });
});
