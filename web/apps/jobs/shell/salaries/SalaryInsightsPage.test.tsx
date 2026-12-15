/**
 * @vitest-environment happy-dom
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SalaryInsightsResponse } from './salaryInsightsApi';

const { mockGetSalaryInsights } = vi.hoisted(() => ({ mockGetSalaryInsights: vi.fn() }));

vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => false }));

vi.mock('./salaryInsightsApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./salaryInsightsApi')>();
  return { ...actual, getSalaryInsights: mockGetSalaryInsights };
});

import { SalaryInsightsPage } from './SalaryInsightsPage';
import { MarketHubPage } from '@jobs/shell/market/MarketHubPage';

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

function renderAt(path = '/jobs/market/salaries', country = 'United States') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/jobs/market/salaries" element={<SalaryInsightsPage country={country} />} />
        <Route path="/jobs/search" element={<h1>Job search</h1>} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );
}

const location = () => screen.getByTestId('location').textContent ?? '';
const PREFS_KEY = 'linearbits:jobs:ui-prefs:v1';
const savedPrefs = () => JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
const openScope = (shown = '6 months · USD') =>
  fireEvent.click(screen.getByRole('button', { name: `Window & currency: ${shown}` }));
const openMore = () => fireEvent.click(screen.getByRole('button', { name: 'More' }));

const DATA: SalaryInsightsResponse = {
  generatedAt: '2026-07-28T12:00:00Z',
  country: 'United States',
  currency: 'USD',
  windowDays: 180,
  total: 200,
  disclosed: 120,
  coverage: 60,
  p10: 60_000,
  p25: 90_000,
  median: 130_000,
  p75: 170_000,
  p90: 220_000,
  changePercent90d: 4,
  titles: [
    {
      key: 'software-engineer',
      label: 'Software Engineer',
      roleCategory: 'software',
      sampleSize: 80,
      companyCount: 20,
      p25: 110_000,
      median: 140_000,
      p75: 170_000,
      confidence: 'high',
      changePercent90d: 3,
    },
    {
      key: 'data-engineer',
      label: 'Data Engineer',
      sampleSize: 40,
      companyCount: 6,
      p25: 120_000,
      median: 150_000,
      p75: 185_000,
      confidence: 'medium',
      changePercent90d: 6,
    },
  ],
  distribution: [
    { min: 60_000, max: 100_000, count: 45 },
    { min: 100_000, max: 160_000, count: 75 },
  ],
  history: [
    { date: '2026-06-01', sampleSize: 90, p25: 88_000, median: 125_000, p75: 165_000 },
    { date: '2026-07-01', sampleSize: 120, p25: 90_000, median: 130_000, p75: 170_000 },
  ],
  workModes: [
    {
      key: 'remote',
      label: 'Remote',
      sampleSize: 70,
      p25: 105_000,
      median: 145_000,
      p75: 180_000,
      confidence: 'high',
    },
    {
      key: 'on-site',
      label: 'On-site',
      sampleSize: 50,
      p25: 80_000,
      median: 115_000,
      p75: 150_000,
      confidence: 'medium',
    },
  ],
  seniority: [
    {
      key: 'senior',
      label: 'Senior',
      sampleSize: 50,
      p25: 130_000,
      median: 165_000,
      p75: 200_000,
      confidence: 'high',
    },
  ],
  methodology: {
    basis: 'annualized',
    statistic: 'percentiles of complete posted-range midpoints',
    source: 'employer-disclosed job posts',
    includesEstimates: false,
    minimumSampleSize: 5,
    minimumCompanyCount: 2,
    minimumOutlierCohort: 20,
    titleGrouping: 'normalized posted title',
    outlierPolicy: 'robust z-score',
    oneSidedRanges: 'excluded from percentiles',
    history: 'snapshots',
    note: 'Currencies are never mixed.',
  },
};

const lastQuery = () => mockGetSalaryInsights.mock.lastCall?.[0] as Record<string, unknown>;

describe('SalaryInsightsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockGetSalaryInsights.mockReset();
    mockGetSalaryInsights.mockResolvedValue(DATA);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('is the Salaries tab panel of the Market hub and switches to Trends', async () => {
    render(
      <MemoryRouter initialEntries={['/jobs/market/salaries']}>
        <Routes>
          <Route path="/jobs/market/salaries" element={<MarketHubPage />} />
          <Route path="/jobs/market" element={<h1>Trends view</h1>} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { name: 'What each job title pays' });
    const tab = screen.getByRole('tab', { name: 'Salaries' });
    expect(tab.getAttribute('aria-selected')).toBe('true');
    const panel = screen.getByRole('tabpanel');
    expect(panel.id).toBe(tab.getAttribute('aria-controls'));
    expect(panel.getAttribute('aria-labelledby')).toBe(tab.id);
    expect(within(panel).getByRole('heading', { name: 'What each job title pays' })).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Trends' }));
    expect(await screen.findByRole('heading', { name: 'Trends view' })).toBeTruthy();
  });

  it('shows a loading skeleton, then the market', async () => {
    let resolve: (data: SalaryInsightsResponse) => void = () => {};
    mockGetSalaryInsights.mockReturnValue(new Promise((done) => (resolve = done)));
    renderAt();
    expect(screen.getByRole('status', { name: 'Loading salary insights' })).toBeTruthy();
    await act(async () => resolve(DATA));
    expect(await screen.findByRole('heading', { name: 'What each job title pays' })).toBeTruthy();
    expect(screen.getByText('Live')).toBeTruthy();
    expect(lastQuery()).toMatchObject({
      country: 'United States',
      currency: 'USD',
      windowDays: 180,
      role: null,
    });
  });

  it('links each title into job search inside the router with its role and pay band', async () => {
    renderAt();
    await screen.findByRole('heading', { name: 'What each job title pays' });

    const [link] = screen.getAllByRole('link', { name: /View Software Engineer jobs/ });
    const href = link?.getAttribute('href') ?? '';
    expect(href.startsWith('/jobs/search?')).toBe(true);
    const params = new URLSearchParams(href.split('?')[1]);
    expect(Object.fromEntries(params)).toEqual({
      q: 'Software Engineer',
      role: 'software',
      salaryCurrency: 'USD',
      salaryMin: '110000',
      salaryMax: '170000',
      sort: 'salary',
    });

    fireEvent.click(link as HTMLElement);
    expect(await screen.findByRole('heading', { name: 'Job search' })).toBeTruthy();
    expect(location()).toMatch(/^\/jobs\/search\?q=Software\+Engineer/);
  });

  it('filters by tech role on the server and keeps the role in the URL', async () => {
    renderAt();
    await screen.findByRole('heading', { name: 'What each job title pays' });
    fireEvent.click(screen.getByRole('button', { name: 'Role' }));
    const roles = screen.getByRole('group', { name: 'Filter salaries by role' });
    expect(
      within(roles).getByRole('button', { name: 'All tech roles' }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(within(roles).queryByRole('button', { name: /product|design|sales/i })).toBeNull();

    fireEvent.click(within(roles).getByRole('button', { name: 'Data' }));
    await waitFor(() => expect(lastQuery()).toMatchObject({ role: 'data' }));
    expect(location()).toBe('/jobs/market/salaries?role=data');
    expect(screen.getByRole('button', { name: 'Role: Data' })).toBeTruthy();

    // A role without its own roleCategory on the row still carries the page's role.
    const [link] = await screen.findAllByRole('link', { name: /View Data Engineer jobs/ });
    expect(link?.getAttribute('href')).toContain('role=data');
  });

  it('hydrates role, window, currency and title search from a deep link', async () => {
    mockGetSalaryInsights.mockResolvedValue({
      ...DATA,
      titles: DATA.titles.filter((row) => row.key === 'data-engineer'),
      titleQuery: 'data',
      titleMatches: 1,
    });
    renderAt('/jobs/market/salaries?role=backend&window=30&currency=CAD&q=data');
    await screen.findByRole('heading', { name: 'What each job title pays' });
    expect(lastQuery()).toMatchObject({
      role: 'backend',
      windowDays: 30,
      currency: 'CAD',
      titleQuery: 'data',
    });
    expect(
      (screen.getByRole('searchbox', { name: 'Search job titles' }) as HTMLInputElement).value,
    ).toBe('data');
    expect(screen.getAllByText('Data Engineer').length).toBeGreaterThan(0);
    expect(screen.queryAllByText('Software Engineer')).toHaveLength(0);
    expect(screen.getByText('1 title matches.')).toBeTruthy();
  });

  it('searches every title on the server once typing pauses, and keeps it in the URL', async () => {
    renderAt();
    await screen.findByRole('heading', { name: 'What each job title pays' });
    const searchbox = screen.getByRole('searchbox', { name: 'Search job titles' });
    const kotlin = {
      key: 'kotlin-developer',
      label: 'Kotlin Developer',
      sampleSize: 2,
      companyCount: 1,
      p25: null,
      median: null,
      p75: null,
      confidence: 'insufficient' as const,
    };
    let answer: (data: SalaryInsightsResponse) => void = () => {};
    mockGetSalaryInsights.mockReturnValue(new Promise((done) => (answer = done)));

    fireEvent.change(searchbox, { target: { value: 'k' } });
    fireEvent.change(searchbox, { target: { value: 'kot' } });
    fireEvent.change(searchbox, { target: { value: 'kotlin' } });
    // The loaded titles narrow at once; the server is asked once typing pauses.
    expect(await screen.findByText('Searching every title in this market…')).toBeTruthy();
    expect(screen.queryByText(/No titles match/)).toBeNull();
    await waitFor(() => expect(mockGetSalaryInsights).toHaveBeenCalledTimes(2));
    expect(lastQuery()).toMatchObject({ titleQuery: 'kotlin' });
    expect(location()).toBe('/jobs/market/salaries?q=kotlin');
    // Only the title card waits: the page is not "updating".
    expect(screen.queryByText('Updating…')).toBeNull();

    await act(async () =>
      answer({ ...DATA, titles: [kotlin], titleQuery: 'kotlin', titleMatches: 1 }),
    );
    expect((await screen.findAllByText('Kotlin Developer')).length).toBeGreaterThan(0);
    expect(screen.getByText('1 title matches.')).toBeTruthy();
    expect(mockGetSalaryInsights).toHaveBeenCalledTimes(2);
  });

  it('names a search with no title and clears just the search', async () => {
    renderAt('/jobs/market/salaries?role=data&q=cobol');
    mockGetSalaryInsights.mockResolvedValue({
      ...DATA,
      titles: [],
      titleQuery: 'cobol',
      titleMatches: 0,
    });
    expect(await screen.findByText('No titles match “cobol”')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    await waitFor(() => expect(location()).toBe('/jobs/market/salaries?role=data'));
    expect(
      (screen.getByRole('searchbox', { name: 'Search job titles' }) as HTMLInputElement).value,
    ).toBe('');
    await waitFor(() => expect(lastQuery()).toMatchObject({ role: 'data', titleQuery: '' }));
  });

  it('says a market is being prepared while its first figures compute', async () => {
    mockGetSalaryInsights.mockImplementation(({ onPreparing }: { onPreparing?: () => void }) => {
      onPreparing?.();
      return new Promise(() => {});
    });
    renderAt();
    expect(await screen.findByRole('status', { name: 'Preparing salary figures' })).toBeTruthy();
    expect(screen.getByText(/The first look can take a few seconds/)).toBeTruthy();
  });

  it('drops the live dot on older figures and looks once more for the newer ones', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockGetSalaryInsights.mockResolvedValue({ ...DATA, stale: true });
    renderAt();
    await screen.findByRole('heading', { name: 'What each job title pays' });
    expect(screen.queryByText('Live')).toBeNull();
    expect(mockGetSalaryInsights).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    await waitFor(() => expect(mockGetSalaryInsights).toHaveBeenCalledTimes(2));
    // The same older snapshot again does not start a polling loop.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(mockGetSalaryInsights).toHaveBeenCalledTimes(2);
  });

  it('says no title has enough ranges yet instead of blaming filters that are not set', async () => {
    mockGetSalaryInsights.mockResolvedValue({ ...DATA, titles: [] });
    renderAt();
    expect(await screen.findByText('Not enough data yet for pay per job title')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'What each job title pays' })).toBeNull();
    expect(screen.queryByText('No matching job titles')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('keeps a typed target when a title filter moves the pay card', async () => {
    mockGetSalaryInsights.mockResolvedValue({ ...DATA, titles: [] });
    renderAt();
    const target = await screen.findByLabelText('Your yearly target (USD)');
    fireEvent.change(target, { target: { value: '175000' } });
    expect(screen.getByText(/Top quartile/)).toBeTruthy();

    // A search keeps the title list on screen, so the card moves beside it.
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search job titles' }), {
      target: { value: 'rust' },
    });
    expect(await screen.findByRole('heading', { name: 'What each job title pays' })).toBeTruthy();
    expect((screen.getByLabelText('Your yearly target (USD)') as HTMLInputElement).value).toBe(
      '175000',
    );
    expect(screen.getByText(/Top quartile/)).toBeTruthy();
  });

  it('folds the summary to one pill with the rest behind +N', async () => {
    renderAt();
    await screen.findByRole('heading', { name: 'What each job title pays' });
    const summary = screen.getByRole('group', { name: 'Salary summary' });
    expect(within(summary).getByText('median')).toBeTruthy();
    expect(within(summary).queryByText('middle 50%')).toBeNull();
    expect(within(summary).queryByText('disclose pay')).toBeNull();
    fireEvent.click(within(summary).getByRole('button', { name: '3 more: Salary summary' }));
    expect(screen.getByText('middle 50%')).toBeTruthy();
    expect(screen.getByText('disclose pay')).toBeTruthy();
    expect(screen.getByText('90-day change')).toBeTruthy();
  });

  it('saves the target pay with its currency, restores it next visit and clears it', async () => {
    const first = renderAt('/jobs/market/salaries?role=backend');
    const target = await screen.findByLabelText('Your yearly target (USD)');
    expect(screen.getByText(/kept for your next visit/)).toBeTruthy();
    fireEvent.change(target, { target: { value: 'lots' } });
    expect(screen.getByText('Enter a yearly amount, like 175000 or 175k.')).toBeTruthy();
    fireEvent.change(target, { target: { value: '$175k' } });
    expect(screen.getByText(/Top quartile/)).toBeTruthy();
    expect(savedPrefs().payTarget).toEqual({ amount: 175_000, currency: 'USD' });

    // Find jobs reads salaryMin as a yearly amount in salaryCurrency.
    const link = screen.getByRole('link', { name: 'Jobs paying ≥ $175K' });
    const params = new URLSearchParams(link.getAttribute('href')?.split('?')[1]);
    expect(Object.fromEntries(params)).toEqual({
      salaryMin: '175000',
      salaryCurrency: 'USD',
      role: 'backend',
    });
    first.unmount();

    renderAt();
    const restored = (await screen.findByLabelText('Your yearly target (USD)')) as HTMLInputElement;
    expect(restored.value).toBe('175000');
    expect(screen.getByRole('link', { name: 'Jobs paying ≥ $175K' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear target pay' }));
    expect(restored.value).toBe('');
    expect(savedPrefs().payTarget).toBeNull();
    expect(screen.queryByRole('link', { name: /Jobs paying/ })).toBeNull();
  });

  it('restores a saved target only in its own currency and names it elsewhere', async () => {
    localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({ payTarget: { amount: 90_000, currency: 'EUR' } }),
    );
    const first = renderAt();
    const usd = (await screen.findByLabelText('Your yearly target (USD)')) as HTMLInputElement;
    expect(usd.value).toBe('');
    expect(screen.getByText(/Your saved target is €90K EUR/)).toBeTruthy();
    first.unmount();

    mockGetSalaryInsights.mockResolvedValue({ ...DATA, currency: 'EUR' });
    renderAt('/jobs/market/salaries?currency=EUR');
    const eur = (await screen.findByLabelText('Your yearly target (EUR)')) as HTMLInputElement;
    expect(eur.value).toBe('90000');
    expect(screen.getByRole('link', { name: 'Jobs paying ≥ €90K' }).getAttribute('href')).toContain(
      'salaryCurrency=EUR',
    );
  });

  it('reloads for a new history window and records it in the URL', async () => {
    renderAt();
    await screen.findByRole('heading', { name: 'What each job title pays' });
    openScope();
    fireEvent.click(screen.getByRole('button', { name: '1 year' }));
    await waitFor(() => expect(lastQuery()).toMatchObject({ windowDays: 365 }));
    expect(location()).toBe('/jobs/market/salaries?window=365');
  });

  it('defaults the currency by market and accepts an override', async () => {
    renderAt('/jobs/market/salaries', 'Germany');
    await screen.findByRole('heading', { name: 'What each job title pays' });
    expect(lastQuery()).toMatchObject({ currency: 'EUR' });
    openScope('6 months · EUR');
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Salary currency' })).getByRole('button', {
        name: 'GBP',
      }),
    );
    await waitFor(() => expect(lastQuery()).toMatchObject({ currency: 'GBP' }));
    expect(location()).toBe('/jobs/market/salaries?currency=GBP');
  });

  it('labels preview data and locks its currency', async () => {
    mockGetSalaryInsights.mockResolvedValue({ ...DATA, preview: true });
    renderAt();
    expect(await screen.findByText('Live salary analytics aren’t connected here')).toBeTruthy();
    // The explanation sits behind one "Why" popover instead of a banner.
    expect(screen.queryByText(/fixed sample of tech roles/)).toBeNull();
    fireEvent.click(
      screen.getByRole('button', { name: 'Why: Live salary analytics aren’t connected here' }),
    );
    expect(screen.getByText(/fixed sample of tech roles/)).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    openScope();
    const currencies = screen.getByRole('group', { name: 'Salary currency' });
    expect(
      (within(currencies).getByRole('button', { name: 'EUR' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (within(currencies).getByRole('button', { name: 'USD' }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('explains sample sizes and confidence levels', async () => {
    renderAt();
    await screen.findByRole('heading', { name: 'What each job title pays' });
    openMore();
    fireEvent.click(screen.getByRole('button', { name: /How to read/ }));
    const method = await screen.findByRole('dialog', { name: 'How to read these numbers' });
    expect(
      within(method).getByText(/at least 5 complete ranges from 2 different companies/),
    ).toBeTruthy();
    expect(within(method).getByText('30+ complete ranges from 10+ companies')).toBeTruthy();
    expect(within(method).getByText(/120 of 200 tracked postings list a USD range/)).toBeTruthy();
    // The headline stays one short line: the coverage count lives in the sheet.
    expect(screen.getByText(/Yearly pay posted in tech roles in/)).toBeTruthy();
  });

  it('names every market plainly instead of "Global"', async () => {
    mockGetSalaryInsights.mockResolvedValue({ ...DATA, country: '' });
    renderAt('/jobs/market/salaries', '');
    expect(await screen.findByText(/Yearly pay posted in tech roles, every market/)).toBeTruthy();
    expect(screen.queryByText('Global')).toBeNull();
  });

  it('keeps the last results and offers a retry when a refresh fails', async () => {
    renderAt();
    await screen.findByRole('heading', { name: 'What each job title pays' });
    mockGetSalaryInsights.mockResolvedValueOnce(null);
    openScope();
    fireEvent.click(screen.getByRole('button', { name: '30 days' }));
    expect(await screen.findByText('Showing the last results that loaded')).toBeTruthy();
    expect(screen.getByText('Figures use your previous filters.')).toBeTruthy();
    expect(screen.getAllByText('Software Engineer').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(screen.queryByText('Showing the last results that loaded')).toBeNull(),
    );
  });

  it('refreshes live salary figures on tab return without blanking the results', async () => {
    let finishRefresh!: (data: SalaryInsightsResponse) => void;
    const pending = new Promise<SalaryInsightsResponse>((resolve) => {
      finishRefresh = resolve;
    });
    mockGetSalaryInsights.mockResolvedValueOnce(DATA).mockReturnValueOnce(pending);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    renderAt();
    await screen.findByRole('heading', { name: 'What each job title pays' });

    clock.mockReturnValue(now + 10 * 60_000 - 1);
    act(() => window.dispatchEvent(new Event('focus')));
    expect(mockGetSalaryInsights).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(now + 10 * 60_000 + 1);
    act(() => window.dispatchEvent(new Event('focus')));
    await waitFor(() => expect(mockGetSalaryInsights).toHaveBeenCalledTimes(2));
    expect(screen.getAllByText('Software Engineer').length).toBeGreaterThan(0);
    expect(screen.getByText('Updating…')).toBeTruthy();

    await act(async () => finishRefresh({ ...DATA, median: 191_000 }));
    expect((await screen.findAllByText(/\$191K/)).length).toBeGreaterThan(0);
    expect(screen.queryByText('Updating…')).toBeNull();
  });

  it('does not poll fixed salary preview data on tab return', async () => {
    mockGetSalaryInsights.mockResolvedValue({ ...DATA, preview: true });
    renderAt();
    await screen.findByText('Live salary analytics aren’t connected here');
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 11 * 60_000);
    act(() => window.dispatchEvent(new Event('focus')));
    expect(mockGetSalaryInsights).toHaveBeenCalledTimes(1);
  });

  it('keeps previous salary links mapped to their original role while a new role loads', async () => {
    renderAt('/jobs/market/salaries?role=backend');
    await screen.findByRole('heading', { name: 'What each job title pays' });
    mockGetSalaryInsights.mockImplementationOnce(() => new Promise(() => {}));

    fireEvent.click(screen.getByRole('button', { name: 'Role: Backend' }));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Filter salaries by role' })).getByRole('button', {
        name: 'Data',
      }),
    );
    expect(await screen.findByText('Showing previous filter results while updating…')).toBeTruthy();
    expect(lastQuery()).toMatchObject({ role: 'data' });
    const [link] = screen.getAllByRole('link', { name: /View Data Engineer jobs/ });
    expect(link?.getAttribute('href')).toContain('role=backend');
  });

  it('offers a retry when nothing loads', async () => {
    mockGetSalaryInsights.mockResolvedValueOnce(null);
    renderAt();
    expect(await screen.findByText('Salary insights didn’t load')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'What each job title pays' })).toBeTruthy();
  });

  it('keeps the offer comparison usable when salary data fails, in the page currency', async () => {
    mockGetSalaryInsights.mockResolvedValueOnce(null);
    renderAt('/jobs/market/salaries?currency=EUR');
    expect(await screen.findByText('Salary insights didn’t load')).toBeTruthy();
    openMore();
    // How to read needs figures; Compare offers works without them.
    expect(screen.queryByRole('button', { name: /How to read/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Compare offers/ }));
    const offers = await screen.findByRole('region', { name: 'Compare offers' });
    expect(within(offers).getByText(/total pay in EUR/)).toBeTruthy();
    fireEvent.change(within(offers).getByRole('textbox', { name: 'Offer 1 base salary' }), {
      target: { value: '90000' },
    });
    expect(within(offers).getAllByText('€90,000')).toHaveLength(2);
    localStorage.clear();
  });

  it('explains when a role has too little salary evidence', async () => {
    mockGetSalaryInsights.mockResolvedValue({ ...DATA, disclosed: 0, titles: [] });
    renderAt('/jobs/market/salaries?role=qa');
    expect(await screen.findByText('Not enough salary evidence yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all tech roles' }));
    await waitFor(() => expect(location()).toBe('/jobs/market/salaries'));
  });

  it('never claims figures it does not have', async () => {
    mockGetSalaryInsights.mockResolvedValue({
      ...DATA,
      p10: null,
      p25: null,
      p75: null,
      p90: null,
      changePercent90d: null,
      history: [],
      distribution: [],
    });
    renderAt();
    expect(await screen.findByText(/The percentile range is still forming/)).toBeTruthy();
    // No trend: the 90-day tile becomes the employer count, the history card
    // folds into the one "not enough data" line.
    expect(screen.queryByText('90-day change')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'How the range is moving' })).toBeNull();
    expect(screen.getByText('Not enough data yet for the trend over time')).toBeTruthy();
    expect(screen.getByText('Not enough distribution data for this market yet.')).toBeTruthy();
  });

  it('names no fastest-growing title when every median fell', async () => {
    mockGetSalaryInsights.mockResolvedValue({
      ...DATA,
      titles: DATA.titles.map((row) => ({ ...row, changePercent90d: -2 })),
    });
    renderAt();
    expect(await screen.findByText('No title is rising yet')).toBeTruthy();
    expect(screen.getByText('Median and middle 50% over 6 months.')).toBeTruthy();
  });

  it('formats raw server bin labels and offers only currencies with pay', async () => {
    mockGetSalaryInsights.mockResolvedValue({
      ...DATA,
      currencies: [
        { code: 'USD', count: 120 },
        { code: 'EUR', count: 3 },
      ],
      distribution: [
        { key: '1', label: '52000–114375', min: 52_000, max: 114_375, count: 1 },
        { key: '2', label: '114375–131250', min: 114_375, max: 131_250, count: 1 },
        { key: '3', label: '131250–148125', min: 131_250, max: 148_125, count: 1 },
      ],
      workModes: [{ ...DATA.workModes[1]!, label: 'On Site' }, DATA.workModes[0]!],
      seniority: [
        { ...DATA.seniority[0]!, key: 'unspecified', label: 'Unspecified', sampleSize: 90 },
        DATA.seniority[0]!,
      ],
    });
    renderAt();
    const chart = await screen.findByRole('figure', { name: /Distribution of disclosed/ });
    const bins = within(chart).getAllByRole('listitem');
    const binText = (bin: HTMLElement | undefined) =>
      bin?.querySelector('.sr-only')?.textContent ?? '';
    expect(binText(bins[0])).toMatch(/^\$52K–\$114K: 1 posting, 34%$/);
    expect(bins.map((bin) => Number(/(\d+)%$/.exec(binText(bin))?.[1]))).toEqual([34, 33, 33]);
    openScope();
    const currencies = screen.getByRole('group', { name: 'Salary currency' });
    expect(within(currencies).getAllByRole('button')).toHaveLength(2);
    expect(within(currencies).getByRole('button', { name: 'USD 120 pay ranges' })).toBeTruthy();
    expect(within(currencies).getByRole('button', { name: 'EUR 3 pay ranges' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    const modes = screen
      .getByRole('heading', { name: 'By work mode' })
      .closest('section') as HTMLElement;
    expect(
      within(modes)
        .getAllByText(/^(Remote|On-site)$/)
        .map((node) => node.textContent),
    ).toEqual(['Remote', 'On-site']);
    const levels = screen
      .getByRole('heading', { name: 'By seniority' })
      .closest('section') as HTMLElement;
    expect(
      within(levels)
        .getAllByText(/^(Senior|Not stated)$/)
        .map((node) => node.textContent),
    ).toEqual(['Senior', 'Not stated']);
  });

  it('gives the distribution one labelled column per bin', async () => {
    renderAt();
    const chart = await screen.findByRole('figure', { name: /Distribution of disclosed/ });
    const bins = within(chart).getAllByRole('listitem');
    expect(bins).toHaveLength(2);
    expect(within(bins[1]!).getByText('$100K–$160K: 75 postings, 63%')).toBeTruthy();
  });

  it('computes exact interpolated percentile, % delta vs. median, and monthly/hourly pace', async () => {
    renderAt();
    const target = await screen.findByLabelText('Your yearly target (USD)');
    // Only the arithmetic it can stand behind: no made-up city-tier multipliers.
    expect(screen.getByTestId('salary-period-tier-strip').textContent).toMatch(/\/mo · .*\/hr/);
    expect(screen.getByTestId('salary-period-tier-strip').textContent).not.toContain('Tier 1');
    fireEvent.change(target, { target: { value: '150000' } });
    const pctLine = screen.getByTestId('salary-target-percentile');
    expect(pctLine.textContent).toContain('Est. P63 placement');
    expect(pctLine.textContent).toContain('+15% vs. market median');
  });
});
