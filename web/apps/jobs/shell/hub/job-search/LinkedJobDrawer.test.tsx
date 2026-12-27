/**
 * @vitest-environment happy-dom
 */
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ listApplicationsForJobs: vi.fn() }));

vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));
vi.mock('@jobs/shell/jobs/data/jobsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/jobsApi')>()),
  ...api,
}));
vi.mock('@jobs/shell/resumes/data/resumesApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/resumes/data/resumesApi')>()),
  listResumesResult: vi.fn().mockResolvedValue({ ok: true, data: [{ id: 'r1' }] }),
}));
vi.mock('./JobDetailDrawer', () => ({
  JobDetailDrawer: ({ jobId }: { jobId: string }) => (
    <div role="dialog" aria-label={`Posting ${jobId}`} />
  ),
}));

import { LinkedJobDrawer } from './LinkedJobDrawer';

function Where() {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
}

function open() {
  render(
    <MemoryRouter initialEntries={['/jobs/search?job=j1']}>
      <LinkedJobDrawer jobId="j1" onClose={vi.fn()} />
      <Where />
    </MemoryRouter>,
  );
}

afterEach(cleanup);

describe('LinkedJobDrawer', () => {
  it('opens the pipeline record of a posting the Companion captured', async () => {
    api.listApplicationsForJobs.mockResolvedValue([
      { id: 'app-7', jobId: 'j1', job: { id: 'j1', source: 'extension' } },
    ]);
    open();
    expect(await screen.findByText('/jobs/pipeline?app=app-7')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows an employer’s posting', async () => {
    api.listApplicationsForJobs.mockResolvedValue([]);
    open();
    expect(await screen.findByRole('dialog', { name: 'Posting j1' })).toBeTruthy();
  });

  it('still opens the posting when the tracker can’t be read', async () => {
    api.listApplicationsForJobs.mockResolvedValue(null);
    open();
    expect(await screen.findByRole('dialog', { name: 'Posting j1' })).toBeTruthy();
  });
});
