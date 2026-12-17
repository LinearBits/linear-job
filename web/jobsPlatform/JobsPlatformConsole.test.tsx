/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { Profile } from '@linearbits/shared/api/types';
import { attentionItems, tabHref } from './jobsHealth';
import {
  fetchAutoApplyStats,
  fetchJobsKpis,
  listOutbox,
  type JobsKpis,
} from './jobsAdminApi';
import { JobsPlatformConsole as JobsWorkbench } from './JobsPlatformConsole';
import { TestJobsAdminHostProvider } from './testHost.testSupport';

const authState = {
  profile: {
    id: 'owner-1',
    email: 'admin@linearbits.com',
    is_admin: true,
    admin_role: 'owner',
  } as Record<string, unknown>,
};
vi.mock('./jobsAdminApi', async () => ({
  ...(await vi.importActual<typeof import('./jobsAdminApi')>('./jobsAdminApi')),
  fetchJobsKpis: vi.fn(),
  fetchAutoApplyStats: vi.fn(),
  listOutbox: vi.fn(),
}));

/** A healthy KPI payload; each test overrides the numbers it is about. */
function kpis(
  over: {
    candidates?: Partial<JobsKpis['candidates']>;
    outbox?: Partial<JobsKpis['outbox']>;
    employers?: Partial<JobsKpis['employers']>;
  } = {},
): JobsKpis {
  return {
    generatedAt: '2026-11-10T12:00:00Z',
    candidates: {
      applications: 20,
      applications7d: 4,
      resumes: 9,
      activeExtensionTokens: 1,
      ...over.candidates,
    },
    employers: {
      organizations: 2,
      verified: 1,
      manualPending: 0,
      publishedPostings: 3,
      submissions7d: 0,
      ...over.employers,
    },
    credits: { spent30d: 4, granted30d: 25 },
    outbox: {
      notificationPending: 0,
      notificationDead: 0,
      forwardPending: 0,
      forwardStuck: 0,
      emailApplyNeedsReview: 0,
      ...over.outbox,
    },
  };
}

let location = '';
function LocationProbe() {
  const loc = useLocation();
  location = loc.pathname + loc.search;
  return null;
}

function renderAt(entry = '/jobs') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <TestJobsAdminHostProvider profile={authState.profile as unknown as Profile}>
        <JobsWorkbench />
        <LocationProbe />
      </TestJobsAdminHostProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.mocked(fetchJobsKpis).mockResolvedValue({ ok: true, status: 200, data: kpis() });
  vi.mocked(fetchAutoApplyStats).mockResolvedValue({
    ok: true,
    status: 200,
    data: {
      autopilotEnabledProfiles: 2,
      kitsReady: 1,
      assistedApplications: 7,
      creditsGranted: 30,
      creditsConsumed: 7,
      profilesWithCredits: 5,
    },
  });
  vi.mocked(listOutbox).mockResolvedValue({
    ok: true,
    status: 200,
    data: { items: [], total: 0, limit: 50, offset: 0 },
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('JobsWorkbench overview', () => {
  it('says all clear and shows candidate, employer, and AI Apply metrics when healthy', async () => {
    renderAt();
    expect(await screen.findByText(/All clear/)).toBeTruthy();
    expect(screen.getByText('20')).toBeTruthy();
    expect(await screen.findByText('7')).toBeTruthy();
  });

  it('lists what needs attention and badges the tabs that resolve it', async () => {
    vi.mocked(fetchJobsKpis).mockResolvedValue({
      ok: true,
      status: 200,
      data: kpis({
        outbox: { emailApplyNeedsReview: 2, notificationDead: 1 },
        employers: { manualPending: 1 },
      }),
    });
    renderAt();
    const attention = await screen.findByRole('region', { name: 'Needs attention' });
    expect(within(attention).getByText('2 email applications waiting for a decision')).toBeTruthy();
    expect(within(attention).getByRole('link', { name: 'Resolve' }).getAttribute('href')).toBe(
      '/admin/jobs?tab=outbox&kind=email_apply',
    );
    expect(screen.getByRole('tab', { name: /^Mail/ }).textContent).toContain('3');
    expect(screen.getByRole('tab', { name: /^Employers/ }).textContent).toContain('1');
  });

  it('shows the KPI error with a retry instead of an empty dashboard', async () => {
    vi.mocked(fetchJobsKpis).mockResolvedValue({ ok: false, status: 403, error: 'admin required' });
    renderAt();
    expect(await screen.findByText('admin required')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(fetchJobsKpis).toHaveBeenCalledTimes(2));
  });

  it('drops one panel’s filters when switching tabs', async () => {
    renderAt('/jobs?tab=outbox&kind=forward&page=2');
    await screen.findByText(/Nothing stuck/);
    fireEvent.click(screen.getByRole('tab', { name: /^Overview/ }));
    expect(location).toBe('/jobs');
  });
});

describe('Jobs health', () => {
  it('lists nothing when everything is healthy', () => {
    expect(attentionItems(kpis())).toEqual([]);
  });

  it('puts members waiting on an email decision ahead of lower-urgency items', () => {
    const items = attentionItems(
      kpis({
        outbox: { emailApplyNeedsReview: 1, notificationDead: 2, forwardStuck: 1 },
        employers: { manualPending: 1 },
      }),
    );
    expect(items.map((item) => item.id)).toEqual([
      'email-apply',
      'notification-dead',
      'forward-stuck',
      'employers',
    ]);
    expect(items[0]).toMatchObject({
      tone: 'bad',
      title: '1 email application waiting for a decision',
      action: { kind: 'tab', tab: 'outbox', params: { kind: 'email_apply' } },
    });
  });

  it('builds console paths into its own tabs', () => {
    expect(tabHref('overview')).toBe('/admin/jobs');
    expect(tabHref('outbox', { kind: 'forward' })).toBe('/admin/jobs?tab=outbox&kind=forward');
  });
});
