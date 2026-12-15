/**
 * @vitest-environment happy-dom
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MarketPulse } from './marketPulseApi';

const { mockGetPulse, mockTrends, mockTrack, loadSkillVocabulary, navigateToAppUrl, encyclopedia } =
  vi.hoisted(() => ({
    mockGetPulse: vi.fn(),
    mockTrends: vi.fn(),
    mockTrack: vi.fn(),
    loadSkillVocabulary: vi.fn(),
    navigateToAppUrl: vi.fn(),
    encyclopedia: { open: true },
  }));

vi.mock('./marketPulseApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./marketPulseApi')>()),
  getMarketPulse: mockGetPulse,
}));
vi.mock('@jobs/shell/jobs/data/featuresApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/featuresApi')>()),
  getGlobalMarketTrends: mockTrends,
}));
vi.mock('../marketAnalytics', () => ({ trackMarket: mockTrack }));
vi.mock('@/platform/config/useSiteConfigFeatures', () => ({
  useFeatureFlag: (key: string) => (key === 'tech' ? encyclopedia.open : true),
}));
vi.mock('@jobs/shell/jobs/data/skillSpans', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/skillSpans')>()),
  loadSkillVocabulary,
  skillEntryFor: (name: string) =>
    encyclopedia.open && name === 'Kubernetes' ? { id: 'kubernetes', name: 'Kubernetes' } : null,
}));
vi.mock('@/store/workspace', () => ({
  useWorkspaceNavigation: () => ({ navigateToAppUrl }),
  useOptionalWorkspaceNavigation: () => ({ navigateToAppUrl }),
}));

import { MarketPulsePage } from './MarketPulsePage';
import { normalizeMarketPulse } from './marketPulseApi';

const PULSE: MarketPulse = {
  window: '7d',
  generatedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
  newRoles: { total: 140, byRole: { backend: 60, ai: 50, qa: 30 } },
  openRoles: { total: 1_200, byRole: { backend: 500, ai: 400, qa: 300 } },
  topHiring: [
    { companyId: 'g', slug: 'google', name: 'Google', logoUrl: '', newRoles: 12, openRoles: 80 },
  ],
  trendingSkills: [
    { skill: 'Kubernetes', count: 44, delta: 18 },
    { skill: 'cobol', count: 9, delta: -12 },
  ],
  remoteShare: 0.37,
  country: 'United States',
  allMarketsOpen: 1_350,
  compSample: 120,
  compByRole: {
    backend: { p25: 140_000, p50: 165_000, p75: 195_000, currency: 'USD', sample: 84 },
    qa: { p25: 90_000, p50: 110_000, p75: 130_000, currency: 'USD', sample: 22 },
  },
};

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

function renderAt(path = '/jobs/market') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/jobs/market" element={<MarketPulsePage />} />
        <Route path="/jobs/search" element={<h1>Job search</h1>} />
        <Route path="/jobs/market/salaries" element={<h1>Salaries</h1>} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );
}

const location = () => screen.getByTestId('location').textContent ?? '';
const PREFS_KEY = 'linearbits:jobs:ui-prefs:v1';
const section = (name: string) =>
  screen.getByRole('heading', { name }).closest('section') as HTMLElement;

describe('MarketPulsePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    encyclopedia.open = true;
    mockGetPulse.mockResolvedValue({ ok: true, data: PULSE });
    mockTrends.mockResolvedValue(null);
  });

  afterEach(() => vi.restoreAllMocks());

  it('shows the headline numbers for the same market job search uses', async () => {
    renderAt();
    expect(await screen.findByText('1,200')).toBeTruthy();
    expect(mockGetPulse).toHaveBeenCalledWith('7d', expect.any(AbortSignal), '');
    expect(screen.getByText('140')).toBeTruthy();
    expect(screen.getByText('37%')).toBeTruthy();
    // Three pills stay on the row; the rest fold into a "+N" popover.
    expect(screen.queryByText('120')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '1 more: Hiring pulse summary' }));
    // Pay ranges is a count of complete USD ranges, not a share of open roles.
    expect(screen.getByText('120')).toBeTruthy();
    expect(screen.queryByText('10%')).toBeNull();
    expect(screen.getByText(/Updated 2h ago/)).toBeTruthy();
    expect(screen.getByText(/1,350 open across all markets/)).toBeTruthy();
  });

  it('drills each category into job search through the router', async () => {
    renderAt();
    const roles = await screen.findByRole('heading', { name: 'Roles by category' });
    const card = roles.closest('section') as HTMLElement;
    const names = within(card)
      .getAllByRole('link')
      .map((link) => link.textContent);
    expect(names.slice(0, 2)).toEqual(['Backend', '+60']);
    expect(within(card).getByRole('link', { name: 'QA & test' }).getAttribute('href')).toBe(
      '/jobs/search?role=qa',
    );
    const fresh = within(card).getByRole('link', {
      name: /60 new Backend roles in the last 7 days/,
    });
    expect(fresh.getAttribute('href')).toBe('/jobs/search?role=backend&postedWithinDays=7');
    fireEvent.click(fresh);
    expect(await screen.findByRole('heading', { name: 'Job search' })).toBeTruthy();
  });

  it('links top companies to search and skills to search and the Tech Encyclopedia', async () => {
    renderAt();
    await screen.findByText('1,200');
    const hiring = section('Who is hiring');
    expect(
      within(hiring)
        .getByRole('link', { name: /Google/ })
        .getAttribute('href'),
    ).toBe('/jobs/search?company=google');

    const skills = section('Trending skills');
    expect(within(skills).getByRole('link', { name: 'Kubernetes' }).getAttribute('href')).toBe(
      '/jobs/search?skills=Kubernetes',
    );
    // The vocabulary loads from an effect after the first paint.
    await waitFor(() => expect(loadSkillVocabulary).toHaveBeenCalled());
    const learn = within(skills).getByRole('link', {
      name: 'Learn Kubernetes in the Tech Encyclopedia',
    });
    expect(learn.getAttribute('href')).toBe('/learn/tech/kubernetes');
    fireEvent.click(learn);
    expect(navigateToAppUrl).toHaveBeenCalledWith('/learn/tech/kubernetes');
    // Lowercase lexicon tokens are shown with their display label.
    expect(within(skills).getByRole('link', { name: 'Cobol' }).getAttribute('href')).toBe(
      '/jobs/search?skills=cobol',
    );
    expect(within(skills).queryByRole('link', { name: /Learn Cobol/ })).toBeNull();
    expect(within(skills).getByText('+18')).toBeTruthy();
    expect(within(skills).getByText('−12')).toBeTruthy();
  });

  it('skips encyclopedia lookups while the Tech Encyclopedia is closed', async () => {
    encyclopedia.open = false;
    renderAt();
    await screen.findByText('1,200');
    expect(loadSkillVocabulary).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: /Tech Encyclopedia/ })).toBeNull();
  });

  it('shows pay bands per role with their sample size and links to salaries', async () => {
    renderAt();
    await screen.findByText('1,200');
    const pay = section('Pay by role');
    const backend = within(pay).getByRole('link', { name: 'Backend' });
    expect(backend.getAttribute('href')).toBe('/jobs/market/salaries?role=backend');
    expect(within(pay).getByText(/\$165K/)).toBeTruthy();
    expect(within(pay).getByText('84 ranges')).toBeTruthy();
    expect(within(pay).queryByText(/n=/)).toBeNull();
    expect(within(pay).queryByRole('link', { name: 'AI / ML' })).toBeNull();
  });

  it('switches the window from one dropdown pill, keeps it in the URL and refetches', async () => {
    renderAt();
    await screen.findByText('1,200');
    fireEvent.click(screen.getByRole('button', { name: 'Window: 7 days' }));
    fireEvent.click(screen.getByRole('button', { name: '30 days' }));
    await waitFor(() =>
      expect(mockGetPulse).toHaveBeenLastCalledWith('30d', expect.any(AbortSignal), ''),
    );
    expect(location()).toBe('/jobs/market?window=30d');
    fireEvent.click(screen.getByRole('button', { name: 'Window: 30 days' }));
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    await waitFor(() => expect(location()).toBe('/jobs/market'));
  });

  it('keeps the last pulse when a refresh fails', async () => {
    renderAt();
    await screen.findByText('1,200');
    mockGetPulse.mockResolvedValueOnce({ ok: false, status: 503 });
    fireEvent.click(screen.getByRole('button', { name: 'Window: 7 days' }));
    fireEvent.click(screen.getByRole('button', { name: '30 days' }));
    expect(await screen.findByText('Showing the last pulse that loaded')).toBeTruthy();
    expect(screen.getByText('1,200')).toBeTruthy();
  });

  it('revalidates an old pulse on tab return without blanking the charts', async () => {
    let finishRefresh!: (value: { ok: true; data: MarketPulse }) => void;
    const pendingRefresh = new Promise<{ ok: true; data: MarketPulse }>((resolve) => {
      finishRefresh = resolve;
    });
    mockGetPulse
      .mockResolvedValueOnce({ ok: true, data: PULSE })
      .mockReturnValueOnce(pendingRefresh);
    renderAt();
    expect(await screen.findByText('1,200')).toBeTruthy();

    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 10 * 60_000 + 1);
    act(() => window.dispatchEvent(new Event('focus')));
    await waitFor(() => expect(mockGetPulse).toHaveBeenCalledTimes(2));
    expect(screen.getByText('1,200')).toBeTruthy();
    expect(screen.getByText('Updating…')).toBeTruthy();

    await act(async () =>
      finishRefresh({
        ok: true,
        data: { ...PULSE, openRoles: { ...PULSE.openRoles, total: 1_300 } },
      }),
    );
    expect(await screen.findByText('1,300')).toBeTruthy();
    expect(screen.queryByText('Updating…')).toBeNull();
  });

  it('offers a retry when the pulse cannot load', async () => {
    mockGetPulse.mockResolvedValueOnce({ ok: false, status: 500 });
    renderAt();
    expect(await screen.findByText('The hiring pulse didn’t load')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('1,200')).toBeTruthy();
  });

  it('ends loading after a rejected pulse request', async () => {
    mockGetPulse.mockRejectedValueOnce(new Error('network error'));
    renderAt();
    expect(await screen.findByText('The hiring pulse didn’t load')).toBeTruthy();
  });

  it('keeps how it’s counted and secondary links behind More and tracks the remote drill-down', async () => {
    renderAt();
    await screen.findByText('1,200');
    expect(screen.queryByText(/annualized at 2,080 hours/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    const more = screen.getByRole('dialog', { name: 'More' });
    expect(within(more).getByText(/annualized at 2,080 hours/)).toBeTruthy();
    expect(
      within(more)
        .getByRole('link', { name: /Salaries/ })
        .getAttribute('href'),
    ).toBe('/jobs/market/salaries');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'More' })).toBeNull();

    const remote = within(screen.getByRole('group', { name: 'Hiring pulse summary' })).getByRole(
      'link',
      { name: /remote/ },
    );
    expect(remote.getAttribute('href')).toBe('/jobs/search?remote=true');
    fireEvent.click(remote);
    expect(mockTrack).toHaveBeenCalledWith('drilldown_remote');
  });

  it('carries the global velocity on the trends card when the pulse is unavailable', async () => {
    mockGetPulse.mockResolvedValue({ ok: false, status: 500 });
    mockTrends.mockResolvedValue({
      windowDays: 7,
      totalRecentJobs: 900,
      totalPriorJobs: 800,
      velocityDeltaPct: 12.5,
      remoteSharePct: 30,
      salaryDisclosurePct: 45,
      risingSkills: [],
      topHubs: [],
    });
    renderAt();
    expect(await screen.findByText('The hiring pulse didn’t load')).toBeTruthy();
    const card = (
      await screen.findByRole('heading', { name: 'Rising skills & hiring hubs' })
    ).closest('section') as HTMLElement;
    expect(within(card).getByText('+12.5%')).toBeTruthy();
  });

  it('never prints a missing pay quartile as $0', async () => {
    mockGetPulse.mockResolvedValue({
      ok: true,
      data: {
        ...PULSE,
        compByRole: {
          backend: { p25: 0, p50: 165_000, p75: 195_000, currency: 'USD', sample: 84 },
          qa: { p25: 90_000, p50: 110_000, p75: 0, currency: 'USD', sample: 22 },
        },
      },
    });
    renderAt();
    const pay = await screen.findByRole('heading', { name: 'Pay by role' });
    const card = pay.closest('section') as HTMLElement;
    expect(within(card).getByText(/Up to \$195K/)).toBeTruthy();
    expect(within(card).getByText(/\$90K\+/)).toBeTruthy();
    expect(card.textContent).not.toMatch(/\$0\b/);
  });

  it('reads a tiny or missing velocity change as a flat 0.0%, not −0.0%', async () => {
    mockTrends.mockResolvedValue({
      windowDays: 7,
      totalRecentJobs: 900,
      totalPriorJobs: 900,
      velocityDeltaPct: -0.04,
      remoteSharePct: 30,
      salaryDisclosurePct: 45,
      risingSkills: [{ skill: 'Rust', recentCount: 12, priorCount: 12, growthPct: -0.3 }],
      topHubs: [],
    });
    mockGetPulse.mockResolvedValue({ ok: false, status: 500 });
    renderAt();
    const card = (
      await screen.findByRole('heading', { name: 'Rising skills & hiring hubs' })
    ).closest('section') as HTMLElement;
    expect(within(card).getByText('0.0%')).toBeTruthy();
    expect(within(card).getByText('0%')).toBeTruthy();
    expect(within(card).queryByText(/−0/)).toBeNull();
  });

  it('does not repeat this market’s trending skills as a second, differently counted list', async () => {
    mockTrends.mockResolvedValue({
      windowDays: 7,
      country: PULSE.country,
      totalRecentJobs: 900,
      totalPriorJobs: 800,
      velocityDeltaPct: 12.5,
      remoteSharePct: 30,
      salaryDisclosurePct: 45,
      risingSkills: [{ skill: 'kubernetes', recentCount: 4_210, priorCount: 0, growthPct: 0 }],
      topHubs: [{ country: 'Canada', activeJobs: 1_250, remoteJobs: 125, remoteShare: 10 }],
    });
    renderAt();
    const card = (await screen.findByRole('heading', { name: 'Where tech roles are' })).closest(
      'section',
    ) as HTMLElement;
    expect(within(card).queryByText('Fastest-rising skills')).toBeNull();
    expect(within(card).getByText('1,250 open · 10% remote')).toBeTruthy();
    expect(within(card).getByText('45%')).toBeTruthy();
  });

  it('labels a rising skill with no earlier roles as new, not +100%', async () => {
    mockGetPulse.mockResolvedValue({ ok: false, status: 500 });
    mockTrends.mockResolvedValue({
      windowDays: 7,
      totalRecentJobs: 900,
      totalPriorJobs: 800,
      velocityDeltaPct: 12.5,
      remoteSharePct: 30,
      salaryDisclosurePct: 45,
      risingSkills: [{ skill: 'Kubernetes', recentCount: 4_210, priorCount: 0, growthPct: 0 }],
      topHubs: [],
    });
    renderAt();
    const card = (
      await screen.findByRole('heading', { name: 'Rising skills & hiring hubs' })
    ).closest('section') as HTMLElement;
    expect(within(card).getByText('4,210')).toBeTruthy();
    expect(within(card).getByText('new')).toBeTruthy();
    expect(card.textContent).not.toMatch(/\+100%/);
  });

  it('names the market the rising skills were counted in', async () => {
    mockGetPulse.mockResolvedValue({ ok: false, status: 500 });
    mockTrends.mockResolvedValue({
      windowDays: 7,
      country: 'Canada',
      totalRecentJobs: 90,
      totalPriorJobs: 80,
      velocityDeltaPct: 12.5,
      remoteSharePct: 30,
      salaryDisclosurePct: 45,
      risingSkills: [{ skill: 'Go', recentCount: 12, priorCount: 6, growthPct: 100 }],
      topHubs: [],
    });
    renderAt();
    expect(
      await screen.findByText('Skills in Canada, last 7 days · hubs across every market.'),
    ).toBeTruthy();
    expect(screen.queryByText(/^Every market, last 7 days/)).toBeNull();
  });

  it('says so honestly when there are no open roles', async () => {
    mockGetPulse.mockResolvedValue({
      ok: true,
      data: normalizeMarketPulse({}, '7d'),
    });
    renderAt();
    expect(await screen.findByText('No open tech roles yet')).toBeTruthy();
  });

  it('collapses trending skills to one line when no skill qualifies', async () => {
    mockGetPulse.mockResolvedValue({ ok: true, data: { ...PULSE, trendingSkills: [] } });
    renderAt();
    expect(await screen.findByText('No trending skills yet')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Trending skills' })).toBeNull();
  });

  it('stars a trending skill onto the watchlist with its demand, change and a Find jobs link', async () => {
    renderAt();
    await screen.findByText('1,200');
    expect(screen.queryByRole('button', { name: /^Watching/ })).toBeNull();
    const skills = section('Trending skills');
    const star = within(skills).getByRole('button', { name: 'Watch Kubernetes' });
    expect(star.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(star);
    expect(star.getAttribute('aria-pressed')).toBe('true');
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}').watchedSkills).toEqual([
      'Kubernetes',
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Watching (1)' }));
    const list = screen.getByRole('list', { name: 'Watched skills' });
    const row = within(list).getByRole('listitem');
    expect(
      within(row).getByRole('link', { name: 'Find Kubernetes jobs' }).getAttribute('href'),
    ).toBe('/jobs/search?skills=Kubernetes');
    expect(within(row).getByText(/44 roles/)).toBeTruthy();
    expect(within(row).getByText('+18')).toBeTruthy();
  });

  it('shows — for a watched skill the pulse lacks and removes skills from the watchlist', async () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ watchedSkills: ['Rust', 'kubernetes'] }));
    renderAt();
    await screen.findByText('1,200');
    // Matching is case-insensitive: the stored "kubernetes" stars the trending "Kubernetes".
    expect(
      within(section('Trending skills'))
        .getByRole('button', { name: 'Watch Kubernetes' })
        .getAttribute('aria-pressed'),
    ).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Watching (2)' }));
    const rows = within(screen.getByRole('list', { name: 'Watched skills' })).getAllByRole(
      'listitem',
    );
    expect(
      within(rows[0]!).getByRole('link', { name: 'Find Rust jobs' }).getAttribute('href'),
    ).toBe('/jobs/search?skills=Rust');
    expect(within(rows[0]!).getByText('—')).toBeTruthy();
    expect(within(rows[0]!).getByText('Not trending in this window')).toBeTruthy();
    expect(within(rows[1]!).getByText(/44 roles/)).toBeTruthy();

    fireEvent.click(within(rows[0]!).getByRole('button', { name: 'Stop watching Rust' }));
    expect(screen.getByRole('button', { name: 'Watching (1)' })).toBeTruthy();
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}').watchedSkills).toEqual([
      'kubernetes',
    ]);

    // Un-starring the last one from the card hides the watchlist pill.
    fireEvent.click(
      within(section('Trending skills')).getByRole('button', { name: 'Watch Kubernetes' }),
    );
    expect(screen.queryByRole('button', { name: /^Watching/ })).toBeNull();
  });

  it('keeps the watchlist reachable when the pulse fails', async () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ watchedSkills: ['Go'] }));
    mockGetPulse.mockResolvedValue({ ok: false, status: 500 });
    renderAt();
    expect(await screen.findByText('The hiring pulse didn’t load')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Watching (1)' }));
    expect(screen.getByRole('link', { name: 'Find Go jobs' }).getAttribute('href')).toBe(
      '/jobs/search?skills=Go',
    );
    expect(screen.getByText('Not trending in this window')).toBeTruthy();
  });

  it('captions the window of the pulse on screen', async () => {
    mockGetPulse.mockResolvedValue({ ok: true, data: { ...PULSE, window: '30d', topHiring: [] } });
    renderAt();
    expect(await screen.findByText('No new postings in the last 30 days')).toBeTruthy();
    expect(screen.getByText('Most tech roles posted in the last 30 days.')).toBeTruthy();
  });

  it('displays the skill momentum bar and stars rising skills in one click', async () => {
    renderAt();
    await screen.findByText('1,200');
    const momentum = screen.getByTestId('market-pulse-momentum-bar');
    expect(momentum.textContent).toContain('1 rising (Kubernetes leads)');
    fireEvent.click(screen.getByTestId('pulse-watch-top-surging'));
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}').watchedSkills).toEqual([
      'Kubernetes',
    ]);
  });
});

describe('normalizeMarketPulse', () => {
  it('drops unknown categories, bad numbers and empty bands', () => {
    const pulse = normalizeMarketPulse(
      {
        newRoles: { total: Number.NaN, byRole: { backend: 3, other: 9 } as never },
        openRoles: { total: 10, byRole: { backend: 10 } },
        remoteShare: 4,
        compByRole: {
          backend: { p25: 1, p50: 0, p75: 2, currency: 'USD', sample: 3 },
        },
        trendingSkills: [{ skill: '  Go ', count: 2, delta: Number.NaN }],
      },
      '30d',
    );
    expect(pulse.newRoles).toEqual({ total: 0, byRole: { backend: 3 } });
    expect(pulse.remoteShare).toBe(1);
    expect(pulse.compByRole).toEqual({});
    expect(pulse.trendingSkills).toEqual([{ skill: 'Go', count: 2, delta: null }]);
    expect(pulse.window).toBe('30d');
  });

  it('keeps distinct employer ids separate so each search link matches its count', () => {
    const pulse = normalizeMarketPulse(
      {
        topHiring: [
          { companyId: 'a', slug: 'acme', name: 'Acme', logoUrl: '', newRoles: 5, openRoles: 10 },
          { companyId: 'r1', slug: 'rtx', name: 'RTX', logoUrl: '', newRoles: 4, openRoles: 20 },
          {
            companyId: 'r2',
            slug: 'rtx-2',
            name: ' rtx ',
            logoUrl: 'rtx.png',
            newRoles: 3,
            openRoles: 7,
          },
        ],
      },
      '7d',
    );
    expect(pulse.topHiring).toEqual([
      { companyId: 'a', slug: 'acme', name: 'Acme', logoUrl: '', newRoles: 5, openRoles: 10 },
      { companyId: 'r1', slug: 'rtx', name: 'RTX', logoUrl: '', newRoles: 4, openRoles: 20 },
      {
        companyId: 'r2',
        slug: 'rtx-2',
        name: ' rtx ',
        logoUrl: 'rtx.png',
        newRoles: 3,
        openRoles: 7,
      },
    ]);
  });
});
