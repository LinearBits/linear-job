/**
 * @vitest-environment happy-dom
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DirectoryCompany, DirectoryQuery } from './companyDirectoryApi';

const { mockGetDirectory, navigateToAppUrl } = vi.hoisted(() => ({
  mockGetDirectory: vi.fn(),
  navigateToAppUrl: vi.fn(),
}));

vi.mock('./companyDirectoryApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./companyDirectoryApi')>()),
  getCompanyDirectory: mockGetDirectory,
}));
vi.mock('@jobs/shell/jobs/data/featuresApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/featuresApi')>()),
  listCompanyWatches: vi.fn().mockResolvedValue([]),
  upsertCompanyWatch: vi.fn(),
  deleteCompanyWatch: vi.fn(),
  listCompanySuggestions: vi.fn().mockResolvedValue([]),
  createCompanySuggestion: vi.fn().mockResolvedValue({ ok: false, status: 503, error: 'off' }),
}));
vi.mock('@/store/workspace', () => ({
  useWorkspaceNavigation: () => ({ navigateToAppUrl }),
  useOptionalWorkspaceNavigation: () => ({ navigateToAppUrl }),
}));
const auth = vi.hoisted(() => ({ signedIn: true }));
const toasts = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => ({ push: toasts.push }) }));
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => auth.signedIn }));
vi.mock('@jobs/shell/jobs/company/CompanyPopover', () => ({
  CompanyPopoverBody: ({ fallbackName }: { fallbackName: string }) => (
    <p>Profile of {fallbackName}</p>
  ),
}));

import { CompaniesPage } from './CompaniesPage';
import {
  createCompanySuggestion,
  deleteCompanyWatch,
  listCompanySuggestions,
  listCompanyWatches,
  upsertCompanyWatch,
  type CompanySuggestionRecord,
  type CompanyWatchRecord,
} from '@jobs/shell/jobs/data/featuresApi';

function company(overrides: Partial<DirectoryCompany>): DirectoryCompany {
  return {
    id: 'c1',
    slug: 'acme',
    name: 'Acme',
    logoUrl: '',
    openRoles: 12,
    newRoles7d: 3,
    topRoles: ['backend', 'devops'],
    remoteShare: 0.5,
    hasProfile: true,
    boardIds: [],
    ...overrides,
  };
}

/** Runs the Undo of the last toast, as a click on its action would. */
const undoLastToast = () => {
  const action = toasts.push.mock.lastCall?.[2] as { label: string; onClick: () => void };
  expect(action?.label).toBe('Undo');
  act(() => action.onClick());
};

const watchRecord = (companyId: string, name = 'Acme'): CompanyWatchRecord => ({
  id: `w-${companyId}`,
  companyId,
  companyName: name,
  roleCategories: [],
  remoteOnly: false,
  keyword: '',
  active: true,
  activeJobs: 1,
  createdAt: '2026-11-01T00:00:00Z',
});

const GOOGLE = company({ id: 'g', slug: 'google', name: 'Google', openRoles: 40, newRoles7d: 9 });
const ACME = company({});

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

function renderAt(path = '/jobs/market/companies') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/jobs/market/companies" element={<CompaniesPage />} />
        <Route path="/jobs/search" element={<h1>Job search</h1>} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );
}

const location = () => screen.getByTestId('location').textContent ?? '';
const pin = (...slugs: string[]) =>
  localStorage.setItem('linearbits:jobs:ui-prefs:v1', JSON.stringify({ starredCompanies: slugs }));
const cardOf = (name: string) =>
  screen.getByRole('heading', { name, level: 3 }).closest('li') as HTMLElement;
const lastQuery = () => mockGetDirectory.mock.lastCall?.[0] as DirectoryQuery;

describe('CompaniesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    auth.signedIn = true;
    vi.mocked(listCompanyWatches).mockResolvedValue([]);
    toasts.push.mockReset();
    mockGetDirectory.mockReset();
    mockGetDirectory.mockResolvedValue({ ok: true, companies: [GOOGLE, ACME], total: 2 });
  });

  afterEach(() => vi.restoreAllMocks());

  it('loads the catalog-wide directory sorted by open roles', async () => {
    renderAt();
    expect(await screen.findByRole('heading', { name: '2 companies' })).toBeTruthy();
    expect(lastQuery()).toEqual({
      q: '',
      role: null,
      sort: 'open',
      country: '',
      limit: 24,
      offset: 0,
    });
    const card = screen.getByRole('heading', { name: 'Google' }).closest('li') as HTMLElement;
    expect(within(card).getByText(/open\s+roles/)).toBeTruthy();
    expect(within(card).getByText(/\+9 this week/)).toBeTruthy();
    expect(within(card).getByText('Backend')).toBeTruthy();
  });

  it('refreshes visible company results in place and retains them after a failed read', async () => {
    let finishRefresh!: (value: { ok: true; companies: DirectoryCompany[]; total: number }) => void;
    const pending = new Promise<{ ok: true; companies: DirectoryCompany[]; total: number }>(
      (resolve) => {
        finishRefresh = resolve;
      },
    );
    mockGetDirectory
      .mockResolvedValueOnce({ ok: true, companies: [GOOGLE, ACME], total: 2 })
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true, companies: [ACME], total: 1 });
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    renderAt();
    await screen.findByRole('heading', { name: '2 companies' });

    clock.mockReturnValue(now + 5 * 60_000 - 1);
    act(() => window.dispatchEvent(new Event('focus')));
    expect(mockGetDirectory).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(now + 5 * 60_000 + 1);
    act(() => window.dispatchEvent(new Event('focus')));
    await waitFor(() => expect(mockGetDirectory).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('heading', { name: 'Google' })).toBeTruthy();
    expect(screen.getByText('Updating company directory…')).toBeTruthy();

    await act(async () => finishRefresh({ ok: true, companies: [GOOGLE], total: 1 }));
    expect(await screen.findByRole('heading', { name: '1 company' })).toBeTruthy();
    clock.mockReturnValue(now + 10 * 60_000 + 2);
    act(() => window.dispatchEvent(new Event('focus')));
    expect(await screen.findByText('Showing the last company results')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Google' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('heading', { name: 'Acme' })).toBeTruthy();
    expect(screen.queryByText('Showing the last company results')).toBeNull();
  });

  it('opens a company’s roles in job search without a page reload', async () => {
    renderAt('/jobs/market/companies?role=devops');
    const card = (await screen.findByRole('heading', { name: 'Acme' })).closest(
      'li',
    ) as HTMLElement;
    const link = within(card).getByRole('link', { name: 'Acme' });
    expect(link.getAttribute('href')).toBe('/jobs/search?company=acme&role=devops');
    fireEvent.click(link);
    expect(await screen.findByRole('heading', { name: 'Job search' })).toBeTruthy();
  });

  it('links to Learn interview prep only for companies Learn covers', async () => {
    renderAt();
    const google = (await screen.findByRole('heading', { name: 'Google' })).closest(
      'li',
    ) as HTMLElement;
    const prep = within(google).getByRole('link', { name: 'Prepare for Google interviews' });
    expect(prep.getAttribute('href')).toBe('/company-prep?company=google');
    fireEvent.click(prep);
    expect(navigateToAppUrl).toHaveBeenCalledWith('/company-prep?company=google');

    const acme = screen.getByRole('heading', { name: 'Acme' }).closest('li') as HTMLElement;
    expect(within(acme).queryByRole('link', { name: /Prepare for/ })).toBeNull();
  });

  it('falls back to Learn’s bundled logo when the catalog has none', async () => {
    mockGetDirectory.mockResolvedValue({ ok: true, companies: [GOOGLE], total: 1 });
    const { container } = renderAt();
    await screen.findByRole('heading', { name: 'Google' });
    expect(container.querySelector('li img')?.getAttribute('src')).toMatch(/google/);
  });

  it('shows the monogram once both the catalog logo and the bundled mark fail', async () => {
    mockGetDirectory.mockResolvedValue({
      ok: true,
      companies: [{ ...GOOGLE, logoUrl: 'https://cdn.example.com/google.png' }],
      total: 1,
    });
    renderAt();
    const card = (await screen.findByRole('heading', { name: 'Google' })).closest(
      'li',
    ) as HTMLElement;
    fireEvent.error(card.querySelector('img')!);
    expect(card.querySelector('img')?.getAttribute('src')).toMatch(/google/);
    expect(card.querySelector('img')?.getAttribute('src')).not.toContain('cdn.example.com');
    fireEvent.error(card.querySelector('img')!);
    expect(card.querySelector('img')).toBeNull();
    expect(within(card).getByText('G')).toBeTruthy();
  });

  it('searches the whole catalog after typing pauses', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderAt();
    await screen.findByRole('heading', { name: '2 companies' });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search companies' }), {
      target: { value: 'goo' },
    });
    await act(async () => {
      vi.advanceTimersByTime(350);
    });
    await waitFor(() => expect(lastQuery()).toMatchObject({ q: 'goo', offset: 0 }));
    expect(location()).toBe('/jobs/market/companies?q=goo');
    vi.useRealTimers();
  });

  it('keeps a space typed just before the pause, so the next word does not run on', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderAt();
    await screen.findByRole('heading', { name: '2 companies' });
    const box = screen.getByRole('searchbox', { name: 'Search companies' }) as HTMLInputElement;
    fireEvent.change(box, { target: { value: 'goo ' } });
    await act(async () => {
      vi.advanceTimersByTime(350);
    });
    expect(location()).toBe('/jobs/market/companies?q=goo');
    expect(box.value).toBe('goo ');
    vi.useRealTimers();
  });

  it('applies a search at once on Enter, without waiting for the pause', async () => {
    renderAt();
    await screen.findByRole('heading', { name: '2 companies' });
    const box = screen.getByRole('searchbox', { name: 'Search companies' });
    fireEvent.change(box, { target: { value: 'goo' } });
    fireEvent.submit(screen.getByRole('search', { name: 'Find companies' }));
    expect(location()).toBe('/jobs/market/companies?q=goo');
    await waitFor(() => expect(lastQuery()).toMatchObject({ q: 'goo', offset: 0 }));
  });

  it('filters by role and sorts on the server', async () => {
    renderAt();
    await screen.findByRole('heading', { name: '2 companies' });
    fireEvent.click(screen.getByRole('button', { name: 'Hiring for' }));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Hiring for' })).getByRole('button', {
        name: 'Security',
      }),
    );
    await waitFor(() => expect(lastQuery()).toMatchObject({ role: 'security' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sort: Most open' }));
    fireEvent.click(screen.getByRole('button', { name: 'A–Z' }));
    await waitFor(() => expect(lastQuery()).toMatchObject({ role: 'security', sort: 'name' }));
    expect(location()).toBe('/jobs/market/companies?role=security&sort=name');
  });

  it('pages through the directory with the Learn pager', async () => {
    mockGetDirectory.mockResolvedValue({ ok: true, companies: [GOOGLE, ACME], total: 60 });
    renderAt();
    await screen.findByRole('heading', { name: '60 companies' });
    const pager = screen.getByRole('navigation', { name: 'Company pages' });
    expect(within(pager).getByText('Page 1 of 3')).toBeTruthy();
    fireEvent.click(within(pager).getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(lastQuery()).toMatchObject({ offset: 24 }));
    expect(location()).toBe('/jobs/market/companies?page=2');
  });

  it('moves a page past the end back to the last page', async () => {
    mockGetDirectory.mockImplementation(async (query: DirectoryQuery) =>
      query.offset >= 48
        ? { ok: true, companies: [], total: 30 }
        : { ok: true, companies: [GOOGLE, ACME], total: 30 },
    );
    renderAt('/jobs/market/companies?page=5');
    await waitFor(() => expect(location()).toBe('/jobs/market/companies?page=2'));
    await waitFor(() => expect(lastQuery()).toMatchObject({ offset: 24 }));
    expect(await screen.findByRole('heading', { name: 'Google' })).toBeTruthy();
    expect(screen.queryByText('No companies are hiring yet')).toBeNull();
  });

  it('hides empty extras: no About without a profile, no remote chip under 25%', async () => {
    mockGetDirectory.mockResolvedValue({
      ok: true,
      companies: [company({ hasProfile: false, remoteShare: 0.1 })],
      total: 1,
    });
    renderAt();
    const card = (await screen.findByRole('heading', { name: 'Acme' })).closest(
      'li',
    ) as HTMLElement;
    expect(within(card).queryByRole('button', { name: 'About Acme' })).toBeNull();
    expect(within(card).queryByText(/remote/)).toBeNull();
  });

  it('shows a company profile on demand', async () => {
    renderAt();
    const card = (await screen.findByRole('heading', { name: 'Acme' })).closest(
      'li',
    ) as HTMLElement;
    const toggle = within(card).getByRole('button', { name: 'About Acme' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    // It opens over the grid (a popover), so the card keeps its height.
    const panel = screen.getByRole('dialog', { name: 'About Acme' });
    expect(within(panel).getByText('Profile of Acme')).toBeTruthy();
    expect(within(card).queryByText('Profile of Acme')).toBeNull();
  });

  it('offers a retry when the directory fails and clears filters when nothing matches', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockGetDirectory.mockResolvedValueOnce({ ok: false });
    renderAt('/jobs/market/companies?q=zzz');
    expect(await screen.findByText('The company directory didn’t load')).toBeTruthy();
    mockGetDirectory.mockResolvedValueOnce({ ok: true, companies: [], total: 0 });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No companies match “zzz”')).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search companies' }), {
      target: { value: 'new search' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(location()).toBe('/jobs/market/companies'));
    expect(
      (screen.getByRole('searchbox', { name: 'Search companies' }) as HTMLInputElement).value,
    ).toBe('');
    await act(async () => {
      vi.advanceTimersByTime(350);
    });
    expect(location()).toBe('/jobs/market/companies');
    vi.useRealTimers();
  });

  it('clears the company search from the bar, by button or Escape', async () => {
    renderAt('/jobs/market/companies?q=goo');
    const box = screen.getByRole('searchbox', { name: 'Search companies' }) as HTMLInputElement;
    expect(box.value).toBe('goo');
    fireEvent.click(screen.getByRole('button', { name: 'Clear company search' }));
    await waitFor(() => expect(location()).toBe('/jobs/market/companies'));
    expect(box.value).toBe('');
    expect(screen.queryByRole('button', { name: 'Clear company search' })).toBeNull();

    fireEvent.change(box, { target: { value: 'acm' } });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(box.value).toBe('');
  });

  it('names the role when no company is hiring for it', async () => {
    mockGetDirectory.mockResolvedValue({ ok: true, companies: [], total: 0 });
    renderAt('/jobs/market/companies?role=qa');
    expect(await screen.findByText('No companies are hiring for QA & test right now')).toBeTruthy();
  });

  it('stars companies and lists every star across the directory in one request', async () => {
    const INITECH = company({ id: 'i', slug: 'initech', name: 'Initech', openRoles: 5 });
    pin('initech');
    mockGetDirectory.mockImplementation(async (query: DirectoryQuery) => {
      if (query.keys?.length) {
        const all = [GOOGLE, INITECH];
        const companies = all.filter((item) => query.keys?.includes(item.slug));
        return { ok: true, companies, total: companies.length };
      }
      return { ok: true, companies: [GOOGLE, ACME], total: 60 };
    });
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: 'Star Google' }));
    expect(screen.queryByRole('button', { name: /^Pin Google$/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '2 starred' }));

    expect(await screen.findByRole('heading', { name: '2 starred companies' })).toBeTruthy();
    expect(location()).toBe('/jobs/market/companies?view=starred');
    const cards = screen.getAllByRole('heading', { level: 3 }).map((node) => node.textContent);
    expect(cards).toEqual(['Google', 'Initech']);
    expect(screen.queryByRole('navigation', { name: 'Company pages' })).toBeNull();
    const keyed = mockGetDirectory.mock.calls.filter(([query]) => (query as DirectoryQuery).keys);
    expect(keyed).toHaveLength(1);
    expect(keyed[0]?.[0]).toEqual(
      expect.objectContaining({ keys: ['google', 'initech'], role: null, offset: 0, limit: 2 }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Unstar Google' }));
    expect(await screen.findByRole('heading', { name: '1 starred company' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Google' })).toBeNull();
  });

  it('opens the starred view from a shared link', async () => {
    pin('google');
    mockGetDirectory.mockImplementation(async (query: DirectoryQuery) =>
      query.keys?.length
        ? { ok: true, companies: [GOOGLE], total: 1 }
        : { ok: true, companies: [GOOGLE, ACME], total: 2 },
    );
    renderAt('/jobs/market/companies?view=starred');
    expect(await screen.findByRole('heading', { name: '1 starred company' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '1 starred' }));
    expect(await screen.findByRole('heading', { name: '2 companies' })).toBeTruthy();
    expect(location()).toBe('/jobs/market/companies');
  });

  it('says when starred companies are not hiring and returns to the full directory', async () => {
    pin('ghost');
    mockGetDirectory.mockImplementation(async (query: DirectoryQuery) =>
      query.keys?.length
        ? { ok: true, companies: [], total: 0 }
        : { ok: true, companies: [GOOGLE, ACME], total: 2 },
    );
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: '1 starred' }));
    expect(await screen.findByText('No starred company is hiring here')).toBeTruthy();
    expect(screen.getByText('1 starred company has no open tech roles right now.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all companies' }));
    expect(await screen.findByRole('heading', { name: '2 companies' })).toBeTruthy();
  });

  it('offers a retry when starred companies fail to load', async () => {
    pin('acme');
    mockGetDirectory.mockImplementation(async (query: DirectoryQuery) =>
      query.keys?.length ? { ok: false } : { ok: true, companies: [GOOGLE, ACME], total: 2 },
    );
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: '1 starred' }));
    expect(await screen.findByText('Your starred companies didn’t load')).toBeTruthy();
    mockGetDirectory.mockResolvedValue({ ok: true, companies: [ACME], total: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: '1 starred company' })).toBeTruthy();
  });

  it('says when the watched companies fail to load, and retries', async () => {
    vi.mocked(listCompanyWatches).mockResolvedValueOnce(null).mockResolvedValueOnce([]);
    renderAt('/jobs/market/companies?view=watching');
    expect(await screen.findByText('Could not load your watched companies.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(screen.queryByText('Could not load your watched companies.')).toBeNull(),
    );
    expect(listCompanyWatches).toHaveBeenCalledTimes(2);
  });

  it('turns new-role alerts on from a card and lists watched companies', async () => {
    const watch = (companyId: string, name: string): CompanyWatchRecord => ({
      id: `w-${companyId}`,
      companyId,
      companyName: name,
      roleCategories: [],
      remoteOnly: false,
      keyword: '',
      active: true,
      activeJobs: 1,
      createdAt: '2026-11-01T00:00:00Z',
    });
    vi.mocked(listCompanyWatches).mockResolvedValue([watch('g', 'Google')]);
    vi.mocked(upsertCompanyWatch).mockResolvedValue({
      ok: true,
      status: 200,
      data: { watch: watch('c1', 'Acme') },
    });
    mockGetDirectory.mockImplementation(async (query: DirectoryQuery) =>
      query.keys?.length
        ? {
            ok: true,
            companies: [GOOGLE, ACME].filter((item) => query.keys?.includes(item.id)),
            total: 2,
          }
        : { ok: true, companies: [GOOGLE, ACME], total: 2 },
    );
    renderAt();
    expect(await screen.findByRole('button', { name: '1 watching' })).toBeTruthy();
    expect(within(cardOf('Google')).getByText('Alerts on')).toBeTruthy();

    fireEvent.click(within(cardOf('Acme')).getByRole('button', { name: 'More for Acme' }));
    fireEvent.click(screen.getByRole('button', { name: /Alert me to new roles/ }));
    expect(upsertCompanyWatch).toHaveBeenCalledWith({
      companyId: 'c1',
      roleCategories: [],
      remoteOnly: false,
      keyword: '',
    });
    expect(await screen.findByRole('button', { name: '2 watching' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '2 watching' }));
    expect(await screen.findByRole('heading', { name: '2 watched companies' })).toBeTruthy();
    expect(location()).toBe('/jobs/market/companies?view=watching');
  });

  it('puts a failed alert change back and says so', async () => {
    vi.mocked(deleteCompanyWatch).mockResolvedValue({ ok: false, status: 500, error: 'boom' });
    vi.mocked(listCompanyWatches).mockResolvedValue([
      {
        id: 'w1',
        companyId: 'c1',
        roleCategories: [],
        remoteOnly: false,
        keyword: '',
        active: true,
        activeJobs: 1,
        createdAt: '2026-11-01T00:00:00Z',
      },
    ]);
    renderAt();
    expect(await screen.findByRole('button', { name: '1 watching' })).toBeTruthy();
    fireEvent.click(within(cardOf('Acme')).getByRole('button', { name: 'More for Acme' }));
    fireEvent.click(screen.getByRole('button', { name: /Stop new-role alerts/ }));
    await waitFor(() => expect(deleteCompanyWatch).toHaveBeenCalledWith('c1'));
    expect(await screen.findByRole('button', { name: '1 watching' })).toBeTruthy();
  });

  it('never asks a guest’s account for alerts or offers them', async () => {
    auth.signedIn = false;
    renderAt();
    await screen.findByRole('heading', { name: '2 companies' });
    expect(listCompanyWatches).not.toHaveBeenCalled();
    fireEvent.click(within(cardOf('Acme')).getByRole('button', { name: 'More for Acme' }));
    expect(screen.queryByRole('button', { name: /Alert me to new roles/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Hide from Find jobs/ })).toBeTruthy();
  });

  it('hides a company from Find jobs and shows it again', async () => {
    renderAt();
    await screen.findByRole('heading', { name: '2 companies' });
    fireEvent.click(within(cardOf('Acme')).getByRole('button', { name: 'More for Acme' }));
    fireEvent.click(screen.getByRole('button', { name: /Hide from Find jobs/ }));
    const prefs = () =>
      JSON.parse(localStorage.getItem('linearbits:jobs:ui-prefs:v1') ?? '{}').hiddenCompanies;
    await waitFor(() => expect(prefs()).toEqual(['acme']));
    expect(within(cardOf('Acme')).getByText('Hidden from Find jobs')).toBeTruthy();
    fireEvent.click(within(cardOf('Acme')).getByRole('button', { name: 'More for Acme' }));
    fireEvent.click(screen.getByRole('button', { name: /Show in Find jobs/ }));
    await waitFor(() => expect(prefs()).toEqual([]));
  });

  it('undoes a hide instead of hiding again', async () => {
    renderAt();
    await screen.findByRole('heading', { name: '2 companies' });
    const prefs = () =>
      JSON.parse(localStorage.getItem('linearbits:jobs:ui-prefs:v1') ?? '{}').hiddenCompanies;
    fireEvent.click(within(cardOf('Acme')).getByRole('button', { name: 'More for Acme' }));
    fireEvent.click(screen.getByRole('button', { name: /Hide from Find jobs/ }));
    await waitFor(() => expect(prefs()).toEqual(['acme']));
    undoLastToast();
    await waitFor(() => expect(prefs()).toEqual([]));
    expect(within(cardOf('Acme')).queryByText('Hidden from Find jobs')).toBeNull();
    // Undo never toasts again, and a second Undo click keeps it shown.
    expect(toasts.push).toHaveBeenCalledTimes(1);
  });

  it('undoes new-role alerts instead of adding a second watch', async () => {
    vi.mocked(upsertCompanyWatch).mockResolvedValue({
      ok: true,
      status: 200,
      data: { watch: watchRecord('c1') },
    });
    vi.mocked(deleteCompanyWatch).mockResolvedValue({
      ok: true,
      status: 200,
      data: { deleted: true },
    });
    renderAt();
    await screen.findByRole('heading', { name: '2 companies' });
    fireEvent.click(within(cardOf('Acme')).getByRole('button', { name: 'More for Acme' }));
    fireEvent.click(screen.getByRole('button', { name: /Alert me to new roles/ }));
    expect(await screen.findByRole('button', { name: '1 watching' })).toBeTruthy();
    await waitFor(() => expect(toasts.push).toHaveBeenCalledTimes(1));
    undoLastToast();
    await waitFor(() => expect(deleteCompanyWatch).toHaveBeenCalledWith('c1'));
    expect(upsertCompanyWatch).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('button', { name: /watching/ })).toBeNull());
    expect(within(cardOf('Acme')).queryByText('Alerts on')).toBeNull();
  });

  it('matches a watch made on another of the employer’s boards and stops it there', async () => {
    vi.mocked(listCompanyWatches).mockResolvedValue([watchRecord('acme-feed-board')]);
    vi.mocked(deleteCompanyWatch).mockResolvedValue({
      ok: true,
      status: 200,
      data: { deleted: true },
    });
    mockGetDirectory.mockResolvedValue({
      ok: true,
      companies: [GOOGLE, company({ boardIds: ['c1', 'acme-feed-board'] })],
      total: 2,
    });
    renderAt();
    await screen.findByRole('heading', { name: '2 companies' });
    expect(await within(cardOf('Acme')).findByText('Alerts on')).toBeTruthy();
    fireEvent.click(within(cardOf('Acme')).getByRole('button', { name: 'More for Acme' }));
    expect(screen.queryByRole('button', { name: /Alert me to new roles/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Stop new-role alerts/ }));
    await waitFor(() => expect(deleteCompanyWatch).toHaveBeenCalledWith('acme-feed-board'));
    expect(upsertCompanyWatch).not.toHaveBeenCalled();
  });

  it('undoes stopped alerts by restoring every watch on its own board with its filters', async () => {
    const filtered: CompanyWatchRecord = {
      ...watchRecord('acme-feed-board'),
      roleCategories: ['backend'],
      remoteOnly: true,
      keyword: 'platform',
    };
    vi.mocked(listCompanyWatches).mockResolvedValue([
      { ...filtered, employerId: 'acme-employer' },
      { ...watchRecord('c1'), employerId: 'acme-employer' },
    ]);
    vi.mocked(deleteCompanyWatch).mockResolvedValue({
      ok: true,
      status: 200,
      data: { deleted: true },
    });
    vi.mocked(upsertCompanyWatch).mockImplementation(async (body) => ({
      ok: true,
      status: 200,
      data: {
        watch: {
          ...watchRecord(body.companyId),
          roleCategories: body.roleCategories ?? [],
          remoteOnly: body.remoteOnly ?? false,
          keyword: body.keyword ?? '',
        },
      },
    }));
    mockGetDirectory.mockResolvedValue({
      ok: true,
      companies: [GOOGLE, company({ boardIds: ['c1', 'acme-feed-board'] })],
      total: 2,
    });
    renderAt();
    await screen.findByRole('heading', { name: '2 companies' });
    expect(await within(cardOf('Acme')).findByText('Alerts on')).toBeTruthy();
    fireEvent.click(within(cardOf('Acme')).getByRole('button', { name: 'More for Acme' }));
    fireEvent.click(screen.getByRole('button', { name: /Stop new-role alerts/ }));
    await waitFor(() => expect(deleteCompanyWatch).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(toasts.push).toHaveBeenCalledTimes(1));
    undoLastToast();

    await waitFor(() => expect(upsertCompanyWatch).toHaveBeenCalledTimes(2));
    expect(upsertCompanyWatch).toHaveBeenCalledWith({
      companyId: 'acme-feed-board',
      roleCategories: ['backend'],
      remoteOnly: true,
      keyword: 'platform',
    });
    expect(upsertCompanyWatch).toHaveBeenCalledWith({
      companyId: 'c1',
      roleCategories: [],
      remoteOnly: false,
      keyword: '',
    });
    expect(await within(cardOf('Acme')).findByText('Alerts on')).toBeTruthy();
    // Restored watches stay one watched company.
    expect(await screen.findByRole('button', { name: '1 watching' })).toBeTruthy();
    // Undo never toasts again.
    expect(toasts.push).toHaveBeenCalledTimes(1);
  });

  it('counts two watched boards of one employer as one hiring company', async () => {
    vi.mocked(listCompanyWatches).mockResolvedValue([
      { ...watchRecord('c1'), employerId: 'acme-employer' },
      { ...watchRecord('acme-feed-board'), employerId: 'acme-employer' },
    ]);
    const acme = company({ boardIds: ['c1', 'acme-feed-board'] });
    mockGetDirectory.mockImplementation(async (query: DirectoryQuery) =>
      query.keys?.length
        ? { ok: true, companies: [acme], total: 1 }
        : { ok: true, companies: [GOOGLE, acme], total: 2 },
    );
    renderAt('/jobs/market/companies?view=watching');
    expect(await screen.findByRole('heading', { name: 'Acme', level: 3 })).toBeTruthy();
    expect(screen.queryByText(/no open tech roles/)).toBeNull();
    // The watching pill counts companies, not watches.
    expect(screen.getByRole('button', { name: '1 watching' })).toBeTruthy();
  });

  it('loads a newly picked starred or watched set instead of calling it not hiring', async () => {
    pin('google');
    vi.mocked(listCompanyWatches).mockResolvedValue([watchRecord('c1')]);
    let answerWatched: (value: unknown) => void = () => {};
    mockGetDirectory.mockImplementation(async (query: DirectoryQuery) => {
      if (query.keys?.includes('google')) return { ok: true, companies: [GOOGLE], total: 1 };
      if (query.keys?.length) return new Promise((resolve) => (answerWatched = resolve));
      return { ok: true, companies: [GOOGLE, ACME], total: 2 };
    });
    renderAt('/jobs/market/companies?view=starred');
    expect(await screen.findByRole('heading', { name: '1 starred company' })).toBeTruthy();

    fireEvent.click(await screen.findByRole('button', { name: '1 watching' }));
    await waitFor(() => expect(location()).toBe('/jobs/market/companies?view=watching'));
    expect(screen.queryByText(/no open tech roles/)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Google', level: 3 })).toBeNull();
    await act(async () => answerWatched({ ok: true, companies: [ACME], total: 1 }));
    expect(await screen.findByRole('heading', { name: '1 watched company' })).toBeTruthy();
  });

  it('waits for the account’s watches before showing a shared watched view', async () => {
    let finish!: (rows: CompanyWatchRecord[]) => void;
    vi.mocked(listCompanyWatches).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    mockGetDirectory.mockImplementation(async (query: DirectoryQuery) =>
      query.keys?.length
        ? { ok: true, companies: [ACME], total: 1 }
        : { ok: true, companies: [GOOGLE, ACME], total: 2 },
    );
    renderAt('/jobs/market/companies?view=watching');
    expect(await screen.findByRole('heading', { name: 'Watched companies' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Google', level: 3 })).toBeNull();
    await act(async () => finish([watchRecord('c1')]));
    expect(await screen.findByRole('heading', { name: '1 watched company' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Google', level: 3 })).toBeNull();
  });

  it('uses Learn’s bundled logo by slug even for a company named after an object key', async () => {
    mockGetDirectory.mockResolvedValue({
      ok: true,
      companies: [company({ name: 'Constructor', slug: 'google', id: 'k' })],
      total: 1,
    });
    const { container } = renderAt();
    await screen.findByRole('heading', { name: 'Constructor' });
    expect(container.querySelector('li img')?.getAttribute('src')).toMatch(/google/);
  });

  it('ends loading after a rejected directory request', async () => {
    mockGetDirectory.mockRejectedValueOnce(new Error('network error'));
    renderAt();
    expect(await screen.findByText('The company directory didn’t load')).toBeTruthy();
  });

  it('suggests a careers board from the command row and reloads once it is promoted', async () => {
    const suggestion = (overrides: Partial<CompanySuggestionRecord>): CompanySuggestionRecord => ({
      id: 's1',
      companyName: 'Initech',
      careersUrl: 'https://boards.greenhouse.io/initech',
      detectedProvider: 'greenhouse',
      detectedToken: 'initech',
      status: 'promoted',
      notes: '',
      createdAt: '2026-11-15T00:00:00Z',
      ...overrides,
    });
    let resolveList: (records: CompanySuggestionRecord[]) => void = () => {};
    vi.mocked(listCompanySuggestions).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveList = resolve;
      }),
    );
    vi.mocked(createCompanySuggestion).mockResolvedValueOnce({
      ok: true,
      data: {
        suggestion: suggestion({ promotedCompanyId: 'c9', liveJobCount: 4 }),
        pollRequested: true,
      },
    } as Awaited<ReturnType<typeof createCompanySuggestion>>);
    renderAt();
    await screen.findByRole('heading', { name: '2 companies' });
    const reads = mockGetDirectory.mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('button', { name: /Suggest a company/ }));
    const panel = await screen.findByRole('region', { name: 'Suggest a company careers board' });
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Company name' }), {
      target: { value: ' Initech ' },
    });
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Careers board URL' }), {
      target: { value: 'https://boards.greenhouse.io/initech' },
    });
    fireEvent.submit(
      within(panel).getByRole('button', { name: 'Suggest company' }).closest('form')!,
    );

    expect(
      await within(panel).findByText(
        'Verified greenhouse (initech) · 4 live jobs. Added to the directory and requested a poll.',
      ),
    ).toBeTruthy();
    expect(createCompanySuggestion).toHaveBeenCalledWith({
      companyName: 'Initech',
      careersUrl: 'https://boards.greenhouse.io/initech',
      verifyLive: true,
    });
    await waitFor(() => expect(mockGetDirectory.mock.calls.length).toBeGreaterThan(reads));

    // The recent list landing late keeps the new suggestion instead of replacing it.
    await act(async () => {
      resolveList([suggestion({ id: 's0', companyName: 'Hooli', status: 'pending' })]);
    });
    const names = within(panel)
      .getAllByRole('listitem')
      .map((item) => item.querySelector('span')?.textContent);
    expect(names).toEqual(['Initech', 'Hooli']);

    // Closing the sheet keeps a half-typed draft for next time.
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Company name' }), {
      target: { value: 'Globex' },
    });
    fireEvent.click(
      within(screen.getByRole('dialog')).getAllByRole('button', { name: 'Close' })[0]!,
    );
    expect(screen.queryByRole('region', { name: 'Suggest a company careers board' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('button', { name: /Suggest a company/ }));
    const reopened = await screen.findByRole('region', { name: 'Suggest a company careers board' });
    expect(
      (within(reopened).getByRole('textbox', { name: 'Company name' }) as HTMLInputElement).value,
    ).toBe('Globex');
  });

  it('says so when a suggestion cannot be sent', async () => {
    vi.mocked(createCompanySuggestion).mockRejectedValueOnce(new Error('offline'));
    renderAt();
    await screen.findByRole('heading', { name: '2 companies' });
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('button', { name: /Suggest a company/ }));
    const panel = await screen.findByRole('region', { name: 'Suggest a company careers board' });
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Company name' }), {
      target: { value: 'Initech' },
    });
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Careers board URL' }), {
      target: { value: 'https://boards.greenhouse.io/initech' },
    });
    fireEvent.submit(
      within(panel).getByRole('button', { name: 'Suggest company' }).closest('form')!,
    );
    expect(
      await within(panel).findByText(
        'Couldn’t send that suggestion. Check your connection and try again.',
      ),
    ).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'Suggest company' })).toBeTruthy();
  });

  describe('compare companies', () => {
    const STRIPE = company({
      id: 's',
      slug: 'stripe',
      name: 'Stripe',
      openRoles: 20,
      newRoles7d: 0,
      remoteShare: 0.8,
      topRoles: ['frontend'],
    });
    const HOOLI = company({ id: 'h', slug: 'hooli', name: 'Hooli', remoteShare: 0 });

    const cardOf = (name: string) =>
      screen.getByRole('heading', { name, level: 3 }).closest('li') as HTMLElement;
    const addToCompare = (name: string) => {
      fireEvent.click(within(cardOf(name)).getByRole('button', { name: `More for ${name}` }));
      fireEvent.click(screen.getByRole('button', { name: /Add to compare/ }));
    };
    const tray = () => screen.getByRole('region', { name: 'Companies to compare' });

    it('collects up to three companies from each card’s menu into a tray', async () => {
      mockGetDirectory.mockResolvedValue({
        ok: true,
        companies: [GOOGLE, ACME, STRIPE, HOOLI],
        total: 4,
      });
      renderAt();
      await screen.findByRole('heading', { name: '4 companies' });
      expect(screen.queryByRole('region', { name: 'Companies to compare' })).toBeNull();

      addToCompare('Google');
      expect(within(tray()).getByText('Google')).toBeTruthy();
      const open = within(tray()).getByRole('button', { name: 'Compare 1' }) as HTMLButtonElement;
      expect(open.disabled).toBe(true);
      addToCompare('Acme');
      addToCompare('Stripe');
      expect(within(tray()).getByRole('button', { name: 'Compare 3' })).toBeTruthy();

      // The tray is full: a fourth card offers no add until one is removed.
      fireEvent.click(within(cardOf('Hooli')).getByRole('button', { name: 'More for Hooli' }));
      const full = screen.getByRole('button', { name: /Add to compare/ }) as HTMLButtonElement;
      expect(full.disabled).toBe(true);
      expect(screen.getByText('Compare holds 3; remove one first')).toBeTruthy();
      fireEvent.keyDown(document, { key: 'Escape' });

      // The card's menu removes it again; the tray's × does too.
      fireEvent.click(within(cardOf('Acme')).getByRole('button', { name: 'More for Acme' }));
      fireEvent.click(screen.getByRole('button', { name: /Remove from compare/ }));
      fireEvent.click(within(tray()).getByRole('button', { name: 'Remove Stripe from compare' }));
      expect(within(tray()).queryByText('Stripe')).toBeNull();
      expect(document.activeElement).toBe(
        within(tray()).getByRole('button', { name: 'Remove Google from compare' }),
      );
      expect(within(tray()).getByRole('button', { name: 'Compare 1' })).toBeTruthy();
      fireEvent.click(within(tray()).getByRole('button', { name: 'Clear' }));
      expect(document.activeElement).toBe(
        screen.getByRole('searchbox', { name: 'Search companies' }),
      );
      expect(screen.queryByRole('region', { name: 'Companies to compare' })).toBeNull();
    });

    it('keeps the picks through a search and compares them side by side', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      mockGetDirectory.mockImplementation(async (query: DirectoryQuery) =>
        query.q === 'hoo'
          ? { ok: true, companies: [HOOLI], total: 1 }
          : { ok: true, companies: [GOOGLE, STRIPE], total: 2 },
      );
      pin('stripe');
      renderAt('/jobs/market/companies?role=backend');
      await screen.findByRole('heading', { name: /2 companies/ });
      addToCompare('Google');
      addToCompare('Stripe');

      fireEvent.change(screen.getByRole('searchbox', { name: 'Search companies' }), {
        target: { value: 'hoo' },
      });
      await act(async () => {
        vi.advanceTimersByTime(350);
      });
      await screen.findByRole('heading', { name: 'Hooli', level: 3 });
      expect(screen.queryByRole('heading', { name: 'Google', level: 3 })).toBeNull();
      expect(within(tray()).getByText('Google')).toBeTruthy();
      expect(within(tray()).getByText('Stripe')).toBeTruthy();
      vi.useRealTimers();

      fireEvent.click(within(tray()).getByRole('button', { name: 'Compare 2' }));
      const sheet = screen.getByRole('dialog', { name: 'Compare companies' });
      const table = within(sheet).getByRole('table', { name: 'Company comparison' });
      const scroller = within(sheet).getByRole('region', { name: 'Scrollable company comparison' });
      expect(scroller.contains(table)).toBe(true);
      expect(scroller.tabIndex).toBe(0);
      const columns = within(table).getAllByRole('columnheader');
      expect(columns).toHaveLength(2);
      expect(within(columns[0]!).getByText('Google')).toBeTruthy();
      expect(within(columns[1]!).getByText('Stripe')).toBeTruthy();
      const row = (label: string) =>
        within(table).getByRole('rowheader', { name: label }).closest('tr') as HTMLElement;
      expect(within(row('Open roles')).getByText('40')).toBeTruthy();
      expect(within(row('Open roles')).getByText('(highest)')).toBeTruthy();
      expect(within(row('New this week')).getByText('+9')).toBeTruthy();
      expect(within(row('Remote')).getByText('80%')).toBeTruthy();
      expect(within(row('Hires most for')).getByText('Frontend')).toBeTruthy();
      const pins = within(row('Starred')).getAllByRole('button');
      expect(pins.map((button) => button.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
      fireEvent.click(within(row('Starred')).getByRole('button', { name: 'Star Google' }));
      expect(
        JSON.parse(localStorage.getItem('linearbits:jobs:ui-prefs:v1') ?? '{}').starredCompanies,
      ).toEqual(['stripe', 'google']);
      expect(
        within(row('Roles'))
          .getByRole('link', { name: 'See Stripe roles in Find jobs' })
          .getAttribute('href'),
      ).toBe('/jobs/search?company=stripe&role=backend');
      expect(
        within(row('Roles'))
          .getByRole('link', { name: 'See Stripe remote roles in Find jobs' })
          .getAttribute('href'),
      ).toBe('/jobs/search?company=stripe&role=backend&remote=true');

      // Dropping below two closes the comparison.
      fireEvent.click(within(sheet).getByRole('button', { name: 'Remove Google from compare' }));
      expect(screen.queryByRole('dialog', { name: 'Compare companies' })).toBeNull();
      expect(within(tray()).getByText('Stripe')).toBeTruthy();
    });

    it('links each card’s menu to this week’s and remote roles in Find jobs', async () => {
      renderAt('/jobs/market/companies?role=devops');
      await screen.findByRole('heading', { name: /^2 companies/ });
      fireEvent.click(within(cardOf('Acme')).getByRole('button', { name: 'More for Acme' }));
      expect(screen.getByRole('link', { name: /Posted this week/ }).getAttribute('href')).toBe(
        '/jobs/search?company=acme&role=devops&postedWithinDays=7',
      );
      expect(screen.getByRole('link', { name: /Remote roles/ }).getAttribute('href')).toBe(
        '/jobs/search?company=acme&role=devops&remote=true',
      );
    });

    it('filters loaded companies with quick-slice chips and recovers when a slice has no matches', async () => {
      mockGetDirectory.mockResolvedValue({
        ok: true,
        companies: [
          company({
            id: 'c1',
            slug: 'acme',
            name: 'Acme',
            openRoles: 4,
            newRoles7d: 0,
            remoteShare: 0,
          }),
        ],
        total: 1,
      });
      renderAt();
      await screen.findByRole('heading', { name: '1 company' });
      const sliceBar = screen.getByTestId('companies-quick-slice-bar');
      const all = within(sliceBar).getByRole('button', { name: 'All', pressed: true });
      const large = within(sliceBar).getByRole('button', { name: '10+ open roles' });
      expect(all.getAttribute('aria-description')).toBe('1 company on this page');
      expect(large.getAttribute('aria-description')).toBe('0 companies on this page');
      fireEvent.click(large);
      expect(large.getAttribute('aria-pressed')).toBe('true');
      const recovery = screen.getByTestId('companies-empty-slice-recovery');
      expect(recovery.textContent).toContain('No companies on this page match.');
      fireEvent.click(within(recovery).getByRole('button', { name: 'Reset filter' }));
      expect(screen.getByRole('heading', { name: 'Acme', level: 3 })).toBeTruthy();
    });
  });
});
