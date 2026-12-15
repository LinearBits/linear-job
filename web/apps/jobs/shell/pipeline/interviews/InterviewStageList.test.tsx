/** @vitest-environment happy-dom */
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { fetchApplicationsPage } = vi.hoisted(() => ({ fetchApplicationsPage: vi.fn() }));
vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({ fetchApplicationsPage }));

import { InterviewStageList, trackerCardPath } from './InterviewStageList';

function app(id: string, status: string, jobTitle: string) {
  return {
    id,
    jobId: `job-${id}`,
    status,
    jobTitle,
    jobCompany: 'Acme',
    updatedAt: '2026-11-10T12:00:00Z',
  };
}

afterEach(() => fetchApplicationsPage.mockReset());

describe('InterviewStageList', () => {
  it('lists only roles in the Interviewing stage, each opening its tracker card', async () => {
    fetchApplicationsPage.mockResolvedValue({
      applications: [
        app('a1', 'interviewing', 'Backend Engineer'),
        app('a2', 'applied', 'Frontend Engineer'),
        app('a3', 'interviewing', 'Platform Engineer'),
      ],
      total: 3,
      limit: 100,
      offset: 0,
    });
    render(
      <MemoryRouter>
        <InterviewStageList />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { name: 'In interview stage' })).toBeTruthy();
    expect(screen.getByText('Backend Engineer')).toBeTruthy();
    expect(screen.getByText('Platform Engineer')).toBeTruthy();
    expect(screen.queryByText('Frontend Engineer')).toBeNull();
    expect(fetchApplicationsPage).toHaveBeenCalledWith(8, 'interviewing');
    const link = screen.getByText('Backend Engineer').closest('a');
    expect(link?.getAttribute('href')).toBe(trackerCardPath('a1'));
  });

  it('renders nothing when no role is in the Interviewing stage', async () => {
    fetchApplicationsPage.mockResolvedValue({
      applications: [app('a2', 'applied', 'x')],
      total: 1,
    });
    const { container } = render(
      <MemoryRouter>
        <InterviewStageList />
      </MemoryRouter>,
    );
    await vi.waitFor(() => expect(fetchApplicationsPage).toHaveBeenCalled());
    await vi.waitFor(() => expect(container.textContent).toBe(''));
  });

  it('holds its place with a skeleton while the roles load', () => {
    fetchApplicationsPage.mockReturnValue(new Promise(() => {}));
    render(
      <MemoryRouter>
        <InterviewStageList />
      </MemoryRouter>,
    );
    expect(screen.getByRole('status', { name: 'Loading your interviewing roles' })).toBeTruthy();
  });

  it('shows a retry instead of silently treating a failed load as an empty stage', async () => {
    fetchApplicationsPage.mockResolvedValueOnce(null).mockResolvedValueOnce({
      applications: [app('a1', 'interviewing', 'Backend Engineer')],
      total: 1,
    });
    render(
      <MemoryRouter>
        <InterviewStageList />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Backend Engineer')).toBeTruthy();
  });

  it('links to the tracker’s Interviewing stage when more roles exist than the card can show', async () => {
    fetchApplicationsPage.mockResolvedValue({
      applications: Array.from({ length: 8 }, (_, index) =>
        app(`a${index}`, 'interviewing', `Engineer ${index}`),
      ),
      total: 9,
    });
    render(
      <MemoryRouter>
        <InterviewStageList />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Engineer 0')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'All 9 interviewing roles' }).getAttribute('href'),
    ).toBe('/jobs/pipeline?stage=interviewing');
  });
});
