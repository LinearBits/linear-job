/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const apiMocks = vi.hoisted(() => ({
  getAnalytics: vi.fn(),
  listJobs: vi.fn(),
  listApplicants: vi.fn(),
}));

vi.mock('@jobs/platform/api/employerApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@jobs/platform/api/employerApi')>();
  return {
    ...actual,
    getEmployerAnalytics: apiMocks.getAnalytics,
    listEmployerJobs: apiMocks.listJobs,
    listEmployerApplicants: apiMocks.listApplicants,
  };
});

import type { EmployerJob } from '@jobs/platform/api/employerApi';
import { EmployerDashboard } from './EmployerDashboard';

const organization = {
  id: 'org-1',
  name: 'Acme',
  verificationStatus: 'verified' as const,
  currentUserRole: 'owner' as const,
};

const analytics = {
  activeJobs: 2,
  totalApplicants: 12,
  interviews: 3,
  offers: 1,
  hires: 0,
  stageCounts: { new: 6, screening: 3, interview: 2, offer: 1, hired: 0 },
};

// The one job the org has was last edited long before any applicant moved.
const staleJob = {
  id: 'job-1',
  organizationId: 'org-1',
  version: 1,
  title: 'Platform Engineer',
  workMode: 'remote',
  employmentType: 'full_time',
  sponsorship: false,
  skills: [],
  benefits: [],
  description: '',
  screeningQuestions: [],
  applicationRoute: 'linear',
  status: 'published',
  createdAt: '2026-04-12T00:00:00.000Z',
  updatedAt: '2026-04-12T00:00:00.000Z',
} as unknown as EmployerJob;

describe('EmployerDashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.getAnalytics.mockResolvedValue(analytics);
    apiMocks.listJobs.mockResolvedValue([staleJob]);
    apiMocks.listApplicants.mockResolvedValue({ items: [], total: 0, limit: 5, offset: 0 });
  });

  it('keeps the page of an unverified company when a refresh fails', async () => {
    const unverified = { ...organization, verificationStatus: 'unverified' as const };
    const view = render(
      <EmployerDashboard organization={unverified} onRouteChange={vi.fn()} refreshVersion={0} />,
    );
    expect(await screen.findByText(/You can draft your 1 role now/)).toBeTruthy();
    apiMocks.listJobs.mockRejectedValueOnce(new Error('offline'));
    view.rerender(
      <EmployerDashboard organization={unverified} onRouteChange={vi.fn()} refreshVersion={1} />,
    );
    expect((await screen.findByRole('alert')).textContent).toMatch(/Could not refresh/);
    expect(screen.getByText(/You can draft your 1 role now/)).toBeTruthy();
  });

  it('does not stamp the pipeline stage counts with a job’s edit date', async () => {
    render(<EmployerDashboard organization={organization} onRouteChange={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('Pipeline')).toBeTruthy());
    // Stage counts come from analytics alone, so no jobs[0].updatedAt may be
    // presented as their freshness.
    expect(screen.queryByText(/^Updated /)).toBeNull();
  });

  it('shows an empty pipeline instead of zero shares, and one applicant reads singular', async () => {
    apiMocks.getAnalytics.mockResolvedValue({
      ...analytics,
      totalApplicants: 0,
      stageCounts: { new: 0, screening: 0, interview: 0, offer: 0, hired: 0 },
    });
    apiMocks.listJobs.mockResolvedValue([
      { ...staleJob, department: 'AI / machine learning', applicantCount: 1 },
    ]);
    render(<EmployerDashboard organization={organization} onRouteChange={vi.fn()} />);

    expect(await screen.findByText(/No applicants yet/)).toBeTruthy();
    expect(screen.queryByText('0%')).toBeNull();
    expect(screen.queryByTestId('employer-funnel-conversion')).toBeNull();
    expect(screen.getByText(/^AI \/ ML/)).toBeTruthy();
    expect(screen.getByText('applicant')).toBeTruthy();
  });

  it('opens a role from Your roles and names an untitled draft', async () => {
    apiMocks.listJobs.mockResolvedValue([
      staleJob,
      { ...staleJob, id: 'job-2', title: '', status: 'draft' },
    ]);
    const onOpenRole = vi.fn();
    render(
      <EmployerDashboard
        organization={organization}
        onRouteChange={vi.fn()}
        onOpenRole={onOpenRole}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Edit Platform Engineer' }));
    expect(onOpenRole).toHaveBeenCalledWith('job-1');
    expect(screen.getByText('Untitled role')).toBeTruthy();
  });

  it('shows no invented health score', async () => {
    render(<EmployerDashboard organization={organization} onRouteChange={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Pipeline')).toBeTruthy());
    expect(screen.queryByText('Hiring health')).toBeNull();
    expect(screen.queryByRole('img', { name: /out of 100/ })).toBeNull();
    const conversion = screen.getByTestId('employer-funnel-conversion');
    expect(conversion.textContent).toContain('Interview rate:');
    expect(conversion.textContent).toContain('Offer rate:');
    expect(conversion.textContent).toContain('Hire yield:');
  });

  it('merges the summary numbers into one pipeline strip and lists the latest applicants', async () => {
    apiMocks.listApplicants.mockResolvedValue({
      items: [
        {
          id: 'a-1',
          submissionId: 's-1',
          candidateName: 'Ada Lovelace',
          jobTitle: 'Platform Engineer',
          stage: 'screening',
          submittedAt: '2026-11-20T00:00:00.000Z',
        },
      ],
      total: 1,
      limit: 5,
      offset: 0,
    });
    const onRouteChange = vi.fn();
    const onReviewCandidates = vi.fn();
    render(
      <EmployerDashboard
        organization={organization}
        onRouteChange={onRouteChange}
        onReviewCandidates={onReviewCandidates}
      />,
    );

    // Each stage count appears once, in the strip — no separate KPI row repeats it.
    const screening = await screen.findByRole('button', { name: 'Screening: 3 (25%)' });
    expect(screen.getAllByText('Offer')).toHaveLength(1);
    fireEvent.click(screening);
    expect(onRouteChange).toHaveBeenCalledWith('candidates');

    expect(screen.getByText('Ada Lovelace')).toBeTruthy();
    expect(apiMocks.listApplicants).toHaveBeenCalledWith('org-1', { limit: 5, offset: 0 });
  });

  it('opens Candidates filtered to a role from its applicant count', async () => {
    apiMocks.listJobs.mockResolvedValue([{ ...staleJob, applicantCount: 4 }]);
    const onReviewCandidates = vi.fn();
    render(
      <EmployerDashboard
        organization={organization}
        onRouteChange={vi.fn()}
        onReviewCandidates={onReviewCandidates}
      />,
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Review 4 candidates for Platform Engineer' }),
    );
    expect(onReviewCandidates).toHaveBeenCalledWith('job-1');
  });
});
