/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  hasTestUnsavedChanges as hasAdminUnsavedChanges,
  resetTestUnsavedChanges,
  TestJobsAdminHostProvider,
} from './testHost.testSupport';
import { boardInputError } from './CompanyBoardDialog';
import { IngestSourcesList, intervalLabel, sourceStatus } from './IngestSourcesList';
import {
  getIngestSettings,
  getSourceStats,
  pollIngestSource,
  testAdminSource,
  updateIngestSettings,
  type IngestSettings,
  type IngestSource,
  type SourceStats,
} from './jobsAdminApi';
import { SourceYieldPanel, yieldRows } from './SourceYieldPanel';
import { ROLE_CATEGORIES, sourceLabel } from './jobsVocabulary';

vi.mock('./jobsAdminApi', async () => ({
  ...(await vi.importActual<typeof import('./jobsAdminApi')>('./jobsAdminApi')),
  getSourceStats: vi.fn(),
  getIngestSettings: vi.fn(),
  updateIngestSettings: vi.fn(),
  getAdminIngestHealth: vi.fn().mockResolvedValue([]),
  testAdminSource: vi.fn().mockResolvedValue({ ok: false, status: 503, error: 'off' }),
}));

const zero = {
  boards: 0,
  polledBoards: 0,
  discoveredBoards: 0,
  failingBoards: 0,
  activeJobs: 0,
  new24h: 0,
  new7d: 0,
  new30d: 0,
  totalJobs: 0,
  lastNewAt: null,
};

const STATS: SourceStats = {
  sources: [
    {
      ...zero,
      source: 'greenhouse',
      boards: 40,
      polledBoards: 38,
      discoveredBoards: 12,
      failingBoards: 2,
      activeJobs: 900,
      new24h: 30,
      new7d: 200,
      new30d: 600,
      totalJobs: 1400,
      lastNewAt: '2026-11-10T10:00:00Z',
    },
    {
      ...zero,
      source: 'simplify_newgrad',
      boards: 120,
      activeJobs: 400,
      new24h: 50,
      new7d: 300,
      new30d: 400,
      totalJobs: 450,
    },
  ],
  discoveredBy: { simplify_newgrad: 12 },
  categories: [
    { category: 'backend', activeJobs: 500 },
    { category: 'data', activeJobs: 120 },
  ],
  totals: {
    ...zero,
    source: 'all',
    boards: 160,
    polledBoards: 38,
    activeJobs: 1300,
    new24h: 80,
    new7d: 500,
    new30d: 1000,
    totalJobs: 1850,
  },
  generatedAt: '2026-11-10T12:00:00Z',
};

const SETTINGS: IngestSettings = {
  market: 'us',
  roleCategories: [...ROLE_CATEGORIES],
  autoDiscoverBoards: true,
  techOnly: true,
  ingestEnabled: false,
};

function source(overrides: Partial<IngestSource> = {}): IngestSource {
  return {
    source: 'remotive',
    kind: 'aggregator',
    enabled: true,
    fetchCap: 300,
    priority: 70,
    displayName: 'Remotive',
    description: '',
    homepageUrl: '',
    lastPolledAt: null,
    lastSucceededAt: null,
    lastError: '',
    lastJobCount: 0,
    ...overrides,
  };
}

beforeEach(() => {
  vi.mocked(getSourceStats).mockResolvedValue({ ok: true, status: 200, data: STATS });
  vi.mocked(getIngestSettings).mockResolvedValue({ ok: true, status: 200, data: SETTINGS });
  vi.mocked(updateIngestSettings).mockImplementation(async (patch) => ({
    ok: true,
    status: 200,
    data: { ...SETTINGS, ...patch },
  }));
});

afterEach(() => {
  cleanup();
  resetTestUnsavedChanges();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function renderPanel(sources: IngestSource[] = []) {
  return render(
    <MemoryRouter>
      <TestJobsAdminHostProvider>
        <SourceYieldPanel sources={sources} reload={0} onChanged={() => {}} />
      </TestJobsAdminHostProvider>
    </MemoryRouter>,
  );
}

describe('Where jobs come from', () => {
  it('shows a first poll failure and limits probes to feeds', async () => {
    renderPanel([
      source({
        lastPolledAt: '2026-11-20T20:00:00Z',
        lastSucceededAt: null,
        lastError: 'HTTP 503',
      }),
      source({ source: 'greenhouse', displayName: 'Greenhouse', kind: 'ats' }),
    ]);
    const feed = await screen.findByRole('row', { name: /Remotive/ });
    expect(within(feed).getByText('HTTP 503')).toBeTruthy();
    expect(within(feed).queryByText('Not polled yet')).toBeNull();
    const ats = screen.getByRole('row', { name: /Greenhouse/ });
    expect(within(ats).queryByRole('button', { name: 'Test' })).toBeNull();
  });

  it('keeps each feed test disabled until its own request completes', async () => {
    type ProbeResult = Awaited<ReturnType<typeof testAdminSource>>;
    let finishFirst!: (result: ProbeResult) => void;
    vi.mocked(testAdminSource)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishFirst = resolve;
        }),
      )
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { ok: true, source: 'arbeitnow', count: 2 },
      });
    renderPanel([
      source({ implemented: true }),
      source({ source: 'arbeitnow', displayName: 'Arbeitnow', implemented: true }),
    ]);
    const first = await screen.findByRole('row', { name: /Remotive/ });
    const second = screen.getByRole('row', { name: /Arbeitnow/ });
    fireEvent.click(within(first).getByRole('button', { name: 'Test' }));
    fireEvent.click(within(second).getByRole('button', { name: 'Test' }));
    expect(await within(second).findByText('2 live')).toBeTruthy();
    expect((within(first).getByRole('button', { name: '…' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    await act(async () =>
      finishFirst({ ok: true, status: 200, data: { ok: true, source: 'remotive', count: 1 } }),
    );
    expect(within(first).getByText('1 live')).toBeTruthy();
  });

  it('marks a probe that read roles before a page failed as partial', async () => {
    vi.mocked(testAdminSource).mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: { ok: true, source: 'remotive', count: 3, error: 'remotive: page 2: HTTP 502' },
    });
    renderPanel([source({ implemented: true })]);
    const feed = await screen.findByRole('row', { name: /Remotive/ });
    fireEvent.click(within(feed).getByRole('button', { name: 'Test' }));
    const badge = await within(feed).findByText('3 live · partial: remotive: page 2: HTTP 502');
    expect(badge.className).toContain('text-warn');
  });

  it('joins catalog counts with configured sources, busiest first', () => {
    const rows = yieldRows(STATS, [
      source({
        source: 'simplify_newgrad',
        displayName: 'Simplify new grad',
        lastJobCount: 500,
        lastKeptCount: 265,
      }),
      source({ source: 'adzuna', missingCredentials: ['ADZUNA_APP_ID'] }),
      source({ source: 'workday', kind: 'ats' }),
    ]);
    expect(rows.map((row) => row.source)).toEqual([
      'greenhouse',
      'simplify_newgrad',
      'adzuna',
      'workday',
    ]);
    expect(rows.find((row) => row.source === 'greenhouse')?.kind).toBe('ats');
    expect(rows.find((row) => row.source === 'simplify_newgrad')).toMatchObject({
      kind: 'feed',
      discoveredFromHere: 12,
    });
    expect(rows.find((row) => row.source === 'adzuna')?.activeJobs).toBe(0);
  });

  it('shows totals, per-source rows and the policy, and warns when polling is off', async () => {
    renderPanel([source({ source: 'simplify_newgrad', displayName: 'Simplify new grad' })]);
    expect(await screen.findByText('1,300')).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Jobs by source' })).toBeTruthy();
    expect(screen.getAllByText('Greenhouse').length).toBeGreaterThan(0);
    expect(screen.getByText('Simplify new grad')).toBeTruthy();
    expect(await screen.findByText(/JOBS_INGEST_ENABLED is not set/)).toBeTruthy();
    expect(screen.getByText('Tech roles only')).toBeTruthy();
  });

  it('saves the market and categories the operator picked', async () => {
    renderPanel();
    const worldwide = await screen.findByRole('radio', { name: /^Worldwide/ });
    fireEvent.click(worldwide);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Eng leadership' }));
    fireEvent.click(screen.getByRole('button', { name: /Save policy/ }));
    await waitFor(() => expect(updateIngestSettings).toHaveBeenCalledTimes(1));
    const patch = vi.mocked(updateIngestSettings).mock.calls[0]![0];
    expect(patch.market).toBe('global');
    expect(patch.roleCategories).toHaveLength(ROLE_CATEGORIES.length - 1);
    expect(patch.roleCategories).not.toContain('leadership');
    expect(patch.autoDiscoverBoards).toBe(true);
  });

  it('guards an unsaved policy until it is saved', async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole('radio', { name: /^Worldwide/ }));
    expect(hasAdminUnsavedChanges()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Save policy/ }));
    await waitFor(() => expect(hasAdminUnsavedChanges()).toBe(false));
  });

  it('keeps at least one tech role', async () => {
    vi.mocked(getIngestSettings).mockResolvedValue({
      ok: true,
      status: 200,
      data: { ...SETTINGS, roleCategories: ['backend'] },
    });
    renderPanel();
    const backend = await screen.findByRole('checkbox', { name: 'Backend' });
    expect((backend as HTMLInputElement).disabled).toBe(true);
  });
});

describe('Feed cards', () => {
  it('words each source state', () => {
    expect(sourceStatus(source({ missingCredentials: ['JOOBLE_API_KEY'] })).text).toMatch(
      /JOOBLE_API_KEY is set/,
    );
    expect(sourceStatus(source({ implemented: false })).tone).toBe('warn');
    expect(sourceStatus(source({ lastError: 'HTTP 500' }))).toEqual({
      tone: 'bad',
      text: 'HTTP 500',
    });
    expect(sourceStatus(source()).tone).toBe('idle');
    expect(
      sourceStatus(
        source({
          lastSucceededAt: new Date().toISOString(),
          lastJobCount: 100,
          lastKeptCount: 40,
          lastSkippedCount: 60,
        }),
      ).text,
    ).toMatch(/100 roles fetched .*40 kept, 60 outside the market or not tech/);
  });

  it('guards a feed’s unsaved limits', () => {
    render(
      <TestJobsAdminHostProvider>
        <IngestSourcesList
          sources={[source({ source: 'remotive', fetchCap: 100 })]}
          loading={false}
          error=""
          onRetry={() => {}}
          onChanged={() => {}}
        />
      </TestJobsAdminHostProvider>,
    );
    expect(hasAdminUnsavedChanges()).toBe(false);
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Fetch cap' }), {
      target: { value: '150' },
    });
    expect(hasAdminUnsavedChanges()).toBe(true);
    cleanup();
    expect(hasAdminUnsavedChanges()).toBe(false);
  });

  it('reads intervals the way an operator says them', () => {
    expect(intervalLabel(30)).toBe('every 30 min');
    expect(intervalLabel(120)).toBe('every 2 h');
    expect(intervalLabel(1440)).toBe('daily');
    expect(intervalLabel(4320)).toBe('every 3 days');
  });

  it('labels feeds and providers', () => {
    expect(sourceLabel('hn_whoishiring')).toBe('HN: Who is hiring?');
    expect(sourceLabel('workday')).toBe('Workday');
    expect(sourceLabel('some_new_feed')).toBe('Some New Feed');
  });

  it('validates a Workday site the way the server does', () => {
    const base = { name: 'NVIDIA', atsProvider: 'workday' as const, careersUrl: '' };
    expect(boardInputError({ ...base, boardToken: 'nvidia.wd5/NVIDIAExternalCareerSite' })).toBe(
      '',
    );
    expect(boardInputError({ ...base, boardToken: 'nvidia' })).toMatch(/tenant\.wdN\/site/);
  });
});

describe('Jobs admin client', () => {
  it('polls one feed through its own route', async () => {
    const calls: { url: string; method: string }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), method: init?.method ?? 'GET' });
        return new Response(
          JSON.stringify({ error: 'set JOOBLE_API_KEY on the API service first' }),
          {
            status: 409,
            headers: { 'Content-Type': 'application/json' },
          },
        );
      }),
    );
    const res = await pollIngestSource('jooble');
    expect(calls[0]).toMatchObject({ method: 'POST' });
    expect(calls[0]!.url).toMatch(/\/api\/jobs\/sources\/jooble\/poll$/);
    expect(res).toMatchObject({ ok: false, status: 409, error: /JOOBLE_API_KEY/ });
  });
});
