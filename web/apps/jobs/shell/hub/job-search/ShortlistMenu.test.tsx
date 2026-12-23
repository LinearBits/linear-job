/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import { searchJobPath } from '@jobs/jobsPaths';

const api = vi.hoisted(() => ({
  listJobBookmarksPage: vi.fn(),
  listCompanyWatches: vi.fn().mockResolvedValue([]),
  listJobMutes: vi.fn().mockResolvedValue([]),
  deleteJobBookmark: vi.fn(),
}));
vi.mock('@jobs/shell/jobs/data/featuresApi', () => api);

import { ShortlistMenu } from './ShortlistMenu';
import { resetSavedJobStateForTests } from './savedJobState';

const row = (jobId: string, title: string, extra = {}) => ({
  id: `b-${jobId}`,
  jobId,
  collection: 'Shortlist',
  note: '',
  priority: 3,
  title,
  companyName: 'Acme',
  location: 'Berlin',
  createdAt: '',
  updatedAt: '',
  ...extra,
});

let runtime = createTestRuntime();

beforeEach(() => {
  runtime = createTestRuntime();
  resetSavedJobStateForTests(runtime);
  api.listJobBookmarksPage
    .mockReset()
    .mockResolvedValue([
      row('j1', 'Staff Engineer'),
      row('j2', 'Designer', { jobStatus: 'closed' }),
    ]);
  api.deleteJobBookmark.mockReset();
});
afterEach(() => {
  cleanup();
  resetSavedJobStateForTests(runtime);
});

function renderMenu(onOpen = vi.fn()) {
  render(
    <RuntimeProvider runtime={runtime}>
      <MemoryRouter>
        <ShortlistMenu onOpen={onOpen} />
      </MemoryRouter>
    </RuntimeProvider>,
  );
  return onOpen;
}

describe('ShortlistMenu', () => {
  it('lists shortlisted roles as links that open in place', async () => {
    const onOpen = renderMenu();
    expect(api.listJobBookmarksPage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Shortlisted roles' }));
    const link = await screen.findByRole('link', { name: /Staff Engineer/ });
    expect(screen.getByRole('button', { name: 'Shortlisted roles (2)' })).toBeTruthy();
    expect(link.getAttribute('href')).toBe(searchJobPath('j1'));
    expect(screen.getByText('Acme · Berlin · Closed')).toBeTruthy();

    fireEvent.click(link);
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith('j1'));
  });

  it('unshortlists a role', async () => {
    api.deleteJobBookmark.mockResolvedValue({ ok: true, data: { deleted: true } });
    renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Shortlisted roles' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Designer from shortlist' }));
    await waitFor(() => expect(screen.queryByRole('link', { name: /Designer/ })).toBeNull());
    expect(api.deleteJobBookmark).toHaveBeenCalledWith('j2');
    expect(screen.getByRole('link', { name: /Staff Engineer/ })).toBeTruthy();
  });

  it('explains the empty shortlist', async () => {
    api.listJobBookmarksPage.mockResolvedValue([]);
    renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Shortlisted roles' }));
    expect(await screen.findByText(/in a role’s detail to keep it here/)).toBeTruthy();
  });

  it('says when the shortlist fails to load and retries it', async () => {
    api.listJobBookmarksPage.mockResolvedValueOnce(null);
    renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Shortlisted roles' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Couldn’t load your shortlist',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('link', { name: /Staff Engineer/ })).toBeTruthy();
  });
});
