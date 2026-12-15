/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { Profile } from '@linearbits/shared/api/types';
import { attentionItems, pollFreshness, pollIntervalMinutes, tabHref } from './jobsHealth';
import {
  fetchAutoApplyStats,
  fetchJobsKpis,
  fetchWorkerStatus,
  hideModeratedJob,
  listModeratedJobs,
  listOutbox,
  restoreModeratedJob,
  startJobsPoll,
  type JobsKpis,
  type ModeratedJob,
  type WorkerLoop,
} from './jobsAdminApi';
import { JobsPlatformConsole as JobsWorkbench } from './JobsPlatformConsole';
import { defaultRestoreCategory } from './RestoreJobDialog';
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
  fetchWorkerStatus: vi.fn(),
  fetchAutoApplyStats: vi.fn(),
  startJobsPoll: vi.fn(),
  startLogoEnrichment: vi.fn(),
  listModeratedJobs: vi.fn(),
  restoreModeratedJob: vi.fn(),
  hideModeratedJob: vi.fn(),
  listOutbox: vi.fn(),
}));

/** A healthy KPI payload; each test overrides the numbers it is about. */
function kpis(
  over: {
    catalog?: Partial<JobsKpis['catalog']>;
    outbox?: Partial<JobsKpis['outbox']>;
    employers?: Partial<JobsKpis['employers']>;
  } = {},
): JobsKpis {
  return {
    generatedAt: '2026-11-10T12:00:00Z',
    catalog: {
      boards: 10,
      pollEnabledBoards: 8,
      pollFailedBoards: 0,
      visibleJobs: 1589,
      newJobs24h: 40,
      hiddenNotIT: 0,
      hiddenByOperator: 0,
      keptByOperator: 0,
      unclassified: 0,
      pollStaleMinutes: 12.5,
      ...over.catalog,
    },
    byRole: { software: 513, ai: 337 },
    candidates: {
      applications: 20,
      applications7d: 4,
      resumes: 9,
      savedSearches: 3,
      activeExtensionTokens: 1,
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

const job = (over: Partial<ModeratedJob> = {}): ModeratedJob => ({
  id: 'job-1',
  title: 'Platform Engineer',
  department: 'Infrastructure',
  companyId: 'c-1',
  companyName: 'Acme',
  companySlug: 'acme',
  applyUrl: 'https://boards.example.com/acme/1',
  status: 'active',
  hidden: true,
  moderationReason: 'not_it_role',
  roleCategory: '',
  suggestedRole: 'devops',
  employerPosting: false,
  firstSeenAt: '2026-11-01T00:00:00Z',
  lastSeenAt: '2026-11-10T00:00:00Z',
  ...over,
});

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
  vi.mocked(fetchWorkerStatus).mockResolvedValue({
    ok: true,
    status: 200,
    data: [{ label: 'ATS', lastRunAt: null, runs: 2, intervalSec: 7200, running: false }],
  });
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
  vi.mocked(listModeratedJobs).mockResolvedValue({
    ok: true,
    status: 200,
    data: { items: [job()], total: 1, limit: 50, offset: 0 },
  });
  vi.mocked(restoreModeratedJob).mockResolvedValue({ ok: true, status: 200, data: null });
  vi.mocked(hideModeratedJob).mockResolvedValue({ ok: true, status: 200, data: null });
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
  it('says all clear and explains the catalog when nothing needs an operator', async () => {
    renderAt();
    expect(await screen.findByText(/All clear/)).toBeTruthy();
    expect(screen.getByText('1,589')).toBeTruthy();
    expect(screen.getByText('13 min ago')).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Live roles by category' }).textContent).toContain(
      'AI / ML',
    );
    expect(await screen.findByText('7')).toBeTruthy();
  });

  it('shows failed board polls on the overview despite a fresh catalog poll', async () => {
    vi.mocked(fetchJobsKpis).mockResolvedValue({
      ok: true,
      status: 200,
      data: kpis({ catalog: { pollFailedBoards: 3 } }),
    });
    renderAt();
    const attention = await screen.findByRole('region', { name: 'Needs attention' });
    expect(within(attention).getByText('Last poll failed on 3 boards')).toBeTruthy();
    expect(
      within(attention).getByRole('link', { name: 'Review boards' }).getAttribute('href'),
    ).toBe('/admin/jobs?tab=sources&status=failed');
    expect(within(attention).queryByText(/All clear/)).toBeNull();
  });

  it('lists what needs attention and badges the tabs that resolve it', async () => {
    vi.mocked(fetchJobsKpis).mockResolvedValue({
      ok: true,
      status: 200,
      data: kpis({
        catalog: { hiddenNotIT: 15, pollStaleMinutes: null },
        outbox: { emailApplyNeedsReview: 2, notificationDead: 1 },
        employers: { manualPending: 1 },
      }),
    });
    renderAt();
    const attention = await screen.findByRole('region', { name: 'Needs attention' });
    expect(within(attention).getByText('No board has been polled yet')).toBeTruthy();
    expect(within(attention).getByText('2 email applications waiting for a decision')).toBeTruthy();
    expect(within(attention).getByRole('link', { name: 'Resolve' }).getAttribute('href')).toBe(
      '/admin/jobs?tab=outbox&kind=email_apply',
    );
    expect(screen.getByRole('tab', { name: /^Moderation/ }).textContent).toContain('15');
    expect(screen.getByRole('tab', { name: /^Mail/ }).textContent).toContain('3');
    expect(screen.getByRole('tab', { name: /^Employers/ }).textContent).toContain('1');
  });

  it('starts a poll from the header and words a running one as information', async () => {
    vi.mocked(startJobsPoll)
      .mockResolvedValueOnce({ ok: true, status: 200, data: { status: 'poll started' } })
      .mockResolvedValueOnce({ ok: false, status: 409, error: 'a poll is already running' });
    renderAt();
    await screen.findByText(/All clear/);
    const poll = screen.getAllByRole('button', { name: /Poll now/ })[0]!;
    fireEvent.click(poll);
    expect(await screen.findByText(/Polling every board and feed/)).toBeTruthy();
    await waitFor(() => expect(fetchJobsKpis).toHaveBeenCalledTimes(2));
    fireEvent.click(poll);
    expect(await screen.findByText('A poll is already running.')).toBeTruthy();
  });

  it('shows the KPI error with a retry instead of an empty dashboard', async () => {
    vi.mocked(fetchJobsKpis).mockResolvedValue({ ok: false, status: 403, error: 'admin required' });
    renderAt();
    expect(await screen.findByText('admin required')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(fetchJobsKpis).toHaveBeenCalledTimes(2));
  });

  it('drops one panel’s filters when switching tabs', async () => {
    renderAt('/jobs?tab=moderation&reason=all&q=acme&page=2');
    await screen.findByRole('button', { name: /Restore Platform Engineer/ });
    fireEvent.click(screen.getByRole('tab', { name: /^Mail/ }));
    expect(location).toBe('/jobs?tab=outbox');
    expect(await screen.findByText(/Nothing stuck/)).toBeTruthy();
  });
});

describe('JobsWorkbench moderation', () => {
  it('reads the reason, search and page from the URL', async () => {
    renderAt('/jobs?tab=moderation&reason=operator_kept&q=acme&page=2');
    await screen.findByRole('button', { name: /Restore Platform Engineer/ });
    expect(listModeratedJobs).toHaveBeenLastCalledWith({
      reason: 'operator_kept',
      q: 'acme',
      limit: 50,
      offset: 50,
    });
    expect(screen.getByText(/Restored by hand/)).toBeTruthy();
  });

  it('restores under the classifier’s tech verdict by default, then re-reads queue and badges', async () => {
    renderAt('/jobs?tab=moderation');
    fireEvent.click(await screen.findByRole('button', { name: /Restore Platform Engineer/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Restore to the board' });
    expect((within(dialog).getByRole('combobox') as HTMLSelectElement).value).toBe('devops');
    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'backend' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(restoreModeratedJob).toHaveBeenCalledWith('job-1', 'backend'));
    expect(await screen.findByText(/Restored “Platform Engineer” as Backend/)).toBeTruthy();
    await waitFor(() => expect(listModeratedJobs).toHaveBeenCalledTimes(2));
    expect(fetchJobsKpis).toHaveBeenCalledTimes(2);
  });

  it('makes the operator choose when the classifier sees no tech role', async () => {
    vi.mocked(listModeratedJobs).mockResolvedValue({
      ok: true,
      status: 200,
      data: { items: [job({ suggestedRole: 'other' })], total: 1, limit: 50, offset: 0 },
    });
    renderAt('/jobs?tab=moderation');
    fireEvent.click(await screen.findByRole('button', { name: /Restore Platform Engineer/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Restore to the board' });
    expect((within(dialog).getByRole('combobox') as HTMLSelectElement).value).toBe('');
    expect(
      (within(dialog).getByRole('button', { name: 'Restore' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('confirms before hiding a posting for good', async () => {
    renderAt('/jobs?tab=moderation');
    fireEvent.click(await screen.findByRole('button', { name: /Hide Platform Engineer/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Hide this posting for good?' });
    expect(hideModeratedJob).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hide posting' }));
    await waitFor(() => expect(hideModeratedJob).toHaveBeenCalledWith('job-1'));
  });

  it('steps back a page when a decision empties the last one', async () => {
    vi.mocked(listModeratedJobs)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { items: [job()], total: 51, limit: 50, offset: 50 },
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { items: [], total: 50, limit: 50, offset: 50 },
      })
      .mockResolvedValue({
        ok: true,
        status: 200,
        data: {
          items: [job({ id: 'job-2', title: 'Data Engineer' })],
          total: 50,
          limit: 50,
          offset: 0,
        },
      });
    renderAt('/jobs?tab=moderation&page=2');
    fireEvent.click(await screen.findByRole('button', { name: /Hide Platform Engineer/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Hide this posting for good?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hide posting' }));
    expect(await screen.findByRole('button', { name: /Hide Data Engineer/ })).toBeTruthy();
    expect(listModeratedJobs).toHaveBeenLastCalledWith({
      reason: 'not_it_role',
      q: '',
      limit: 50,
      offset: 0,
    });
    expect(location).toBe('/jobs?tab=moderation');
  });

  it('keeps a trailing space typed into the search while the filter applies', async () => {
    renderAt('/jobs?tab=moderation');
    const search = (await screen.findByRole('searchbox', {
      name: 'Search title or company',
    })) as HTMLInputElement;
    fireEvent.change(search, { target: { value: 'platform ' } });
    await waitFor(() =>
      expect(listModeratedJobs).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: 'platform', offset: 0 }),
      ),
    );
    expect(search.value).toBe('platform ');
  });

  it('keeps the dialog open with the server’s refusal', async () => {
    vi.mocked(restoreModeratedJob).mockResolvedValue({
      ok: false,
      status: 404,
      error: 'job not found',
    });
    renderAt('/jobs?tab=moderation');
    fireEvent.click(await screen.findByRole('button', { name: /Restore Platform Engineer/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Restore to the board' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore' }));
    expect(await within(dialog).findByText('job not found')).toBeTruthy();
  });
});

describe('defaultRestoreCategory', () => {
  it('keeps the stored category when recategorizing a visible posting', () => {
    expect(
      defaultRestoreCategory(
        job({ hidden: false, suggestedRole: 'devops', roleCategory: 'backend' }),
      ),
    ).toBe('backend');
  });

  it('prefers the classifier, then the stored category, then nothing', () => {
    expect(defaultRestoreCategory(job({ suggestedRole: 'ai', roleCategory: 'data' }))).toBe('ai');
    expect(defaultRestoreCategory(job({ suggestedRole: 'other', roleCategory: 'data' }))).toBe(
      'data',
    );
    expect(defaultRestoreCategory(job({ suggestedRole: 'other', roleCategory: '' }))).toBe('');
  });
});

const ATS: WorkerLoop = {
  label: 'ATS',
  lastRunAt: null,
  runs: 1,
  intervalSec: 3600,
  running: false,
};

describe('Jobs health', () => {
  it('reads the sweep interval from the ATS loop, else the 2-hour default', () => {
    expect(pollIntervalMinutes([ATS])).toBe(60);
    expect(pollIntervalMinutes([])).toBe(120);
    expect(pollIntervalMinutes(null)).toBe(120);
  });

  it('calls a poll late after 1.5 sweeps and stale after 3', () => {
    expect(pollFreshness(null, 120)).toEqual({ tone: 'bad', label: 'Never polled' });
    expect(pollFreshness(12.5, 120)).toEqual({ tone: 'good', label: '13 min ago' });
    expect(pollFreshness(200, 120).tone).toBe('warn');
    expect(pollFreshness(400, 120)).toEqual({ tone: 'bad', label: '6.7 h ago' });
  });

  it('lists nothing when everything is healthy', () => {
    expect(attentionItems(kpis(), [ATS])).toEqual([]);
  });

  it('flags failed boards even when the overall catalog poll is fresh', () => {
    const items = attentionItems(kpis({ catalog: { pollFailedBoards: 3 } }), [ATS]);
    expect(items).toMatchObject([
      {
        id: 'board-failures',
        title: 'Last poll failed on 3 boards',
        action: {
          kind: 'tab',
          tab: 'sources',
          params: { status: 'failed' },
          label: 'Review boards',
        },
      },
    ]);
  });

  it('puts members waiting on an email decision ahead of informational items', () => {
    const items = attentionItems(
      kpis({
        catalog: { hiddenNotIT: 15, unclassified: 2, pollStaleMinutes: 1000 },
        outbox: { emailApplyNeedsReview: 1, notificationDead: 2, forwardStuck: 1 },
        employers: { manualPending: 1 },
      }),
      [ATS],
    );
    expect(items.map((item) => item.id)).toEqual([
      'poll',
      'email-apply',
      'notification-dead',
      'forward-stuck',
      'employers',
      'unclassified',
      'moderation',
    ]);
    expect(items[1]).toMatchObject({
      tone: 'bad',
      title: '1 email application waiting for a decision',
      action: { kind: 'tab', tab: 'outbox', params: { kind: 'email_apply' } },
    });
    expect(items[0]?.action).toEqual({ kind: 'poll' });
  });

  it('flags a process with no poll loop, but not an unreadable worker status', () => {
    expect(attentionItems(kpis(), []).map((item) => item.id)).toEqual(['worker']);
    expect(attentionItems(kpis(), null)).toEqual([]);
  });

  it('builds console paths into its own tabs', () => {
    expect(tabHref('overview')).toBe('/admin/jobs');
    expect(tabHref('outbox', { kind: 'forward' })).toBe('/admin/jobs?tab=outbox&kind=forward');
  });
});
