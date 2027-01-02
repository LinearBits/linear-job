/**
 * @vitest-environment happy-dom
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RadarDataset } from '@jobs/lib/radar/radarIndex';
import { useOpeningCounts, type Opening, type OpeningStats } from './openings';

const env = vi.hoisted(() => ({
  signedIn: true,
  wide: true,
  fetch: vi.fn(),
  dataset: null as unknown,
}));

vi.mock('@/platform/session/authContext', () => {
  const state = () => ({
    configured: true,
    loading: false,
    isAnonymous: !env.signedIn,
    impersonating: false,
    userId: env.signedIn ? 'member' : null,
  });
  return { useAuth: state, useAuthOptional: state };
});
vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => env.signedIn }));
vi.mock('@jobs/platform/api/platformClient', () => ({ platformFetchResult: env.fetch }));
vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({
  listApplicationsStrict: () => Promise.resolve({ applications: [] }),
}));
vi.mock('@/lib/utils/useMediaQuery', () => ({ useMediaQuery: () => env.wide }));
vi.mock('@jobs/hooks/useCompanyRadar', () => ({
  useCompanyRadar: () => ({ dataset: env.dataset, error: '', retry: vi.fn() }),
}));
vi.mock('@jobs/shell/hub/job-search/LinkedJobDrawer', () => ({
  LinkedJobDrawer: ({ jobId, onClose }: { jobId: string; onClose: () => void }) => (
    <div role="dialog" aria-label={`Posting ${jobId}`}>
      <button tabIndex={0} type="button" onClick={onClose}>
        Close posting
      </button>
    </div>
  ),
}));

import { invalidateAccountQueries } from '@/platform/api/query/accountQuery';
import { toggleWatchlist } from '@jobs/store/radarWatchlist';
import { FindJobsPage } from './FindJobsPage';

const DATASET: RadarDataset = {
  count: 5,
  providers: { greenhouse: 2, ashby: 1, career_jsonld: 1, workday: 1 },
  companies: [
    { n: 'Acme', s: 'acme', p: 'greenhouse', t: 'acme', i: 'medical' },
    {
      n: 'Beacon Consulting',
      s: 'beacon',
      p: 'greenhouse',
      t: 'beacon',
      k: ['consulting'],
      i: 'business',
    },
    {
      n: 'Civic Partners',
      s: 'civic',
      p: 'workday',
      t: 'civic',
      k: ['consulting', 'government'],
      i: 'government',
    },
    {
      n: 'Delta Advisory',
      s: 'delta',
      p: 'career_jsonld',
      t: '',
      d: 'delta.test',
      k: ['consulting'],
      i: 'financial',
    },
    { n: 'Echo Staffing', s: 'echo', p: 'ashby', t: 'echo', k: ['staffing'], i: 'staffing' },
  ],
} as RadarDataset;

const board = (slug: string, openRoles: number, changes: Partial<OpeningStats> = {}) => ({
  slug,
  source: 'board' as const,
  openRoles,
  newRoles: 0,
  remoteRoles: 0,
  checkedAt: new Date().toISOString(),
  ...changes,
});
const role = (title: string, changes: Partial<Opening> = {}): Opening => ({
  companySlug: 'beacon',
  title,
  location: 'Austin, TX',
  remote: false,
  url: `https://jobs.test/${encodeURIComponent(title)}`,
  postedAt: null,
  ...changes,
});

let known: OpeningStats[] = [];
let excluded: string[] = [];
let detail: { company: OpeningStats | null; roles: Opening[] } = { company: null, roles: [] };
let found: { roles: Opening[]; more: boolean } = { roles: [], more: false };
let refresh: (slugs: string[]) => unknown = () => ({ ok: true, data: { companies: [] } });

const paths = () => env.fetch.mock.calls.map(([path]) => String(path));
const counted = () =>
  env.fetch.mock.calls
    .filter(([path]) => String(path).endsWith('/openings/refresh'))
    .map(([, init]) => JSON.parse(String(init.body)) as { companies: string[]; force: boolean });

function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{pathname + search}</output>;
}
function open(address = '/jobs/search') {
  render(
    <MemoryRouter initialEntries={[address]}>
      <FindJobsPage />
      <Where />
    </MemoryRouter>,
  );
}
const params = () =>
  new URL(screen.getByTestId('where').textContent ?? '', 'https://x.test').searchParams;
const names = () =>
  within(screen.getByRole('table', { name: 'Companies' }))
    .getAllByRole('heading')
    .map((heading) => heading.textContent);
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 800)));

beforeEach(async () => {
  localStorage.clear();
  env.signedIn = true;
  env.wide = true;
  env.dataset = DATASET;
  known = [board('beacon', 12, { newRoles: 3 }), board('civic', 40, { remoteRoles: 5 })];
  excluded = [];
  detail = { company: null, roles: [] };
  found = { roles: [], more: false };
  refresh = () => ({ ok: true, data: { companies: [] } });
  env.fetch.mockReset().mockImplementation((path: string, init?: { body: string }) => {
    const reply = (data: unknown) => Promise.resolve({ ok: true, data });
    if (path === '/api/jobs/companies/openings') return reply({ companies: known });
    if (path === '/api/jobs/companies/excluded') return reply({ companies: excluded });
    if (path.endsWith('/openings/refresh'))
      return Promise.resolve(
        refresh((JSON.parse(init!.body) as { companies: string[] }).companies),
      );
    if (path.startsWith('/api/jobs/companies/')) return reply(detail);
    if (path.startsWith('/api/jobs/openings')) return reply(found);
    return reply({});
  });
  await invalidateAccountQueries(['jobs']);
});
afterEach(cleanup);

describe('Companies & Jobs: companies', () => {
  it('puts the companies with the most open roles first and narrows to consultancies', async () => {
    open();
    await waitFor(() =>
      expect(names().slice(0, 2)).toEqual(['Civic Partners', 'Beacon Consulting']),
    );
    fireEvent.click(screen.getByRole('button', { name: /^Consulting 3/ }));
    expect(names()).toEqual(['Civic Partners', 'Beacon Consulting', 'Delta Advisory']);
    expect(params().get('type')).toBe('consulting');
    fireEvent.click(screen.getByRole('button', { name: /^Consulting 3/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Direct employers 1/ }));
    expect(names()).toEqual(['Acme']);
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(names()).toHaveLength(5);
  });

  it('counts the companies on screen once, without moving rows as numbers arrive', async () => {
    refresh = (slugs) => ({
      ok: true,
      data: { companies: slugs.map((slug) => board(slug, 900)) },
    });
    open();
    await waitFor(() => expect(names()[0]).toBe('Civic Partners'));
    const before = names();
    await settle();
    expect(counted()).toEqual([{ companies: ['acme', 'echo'], force: false }]);
    const list = within(screen.getByRole('table', { name: 'Companies' }));
    expect(await list.findAllByText('900')).toHaveLength(2);
    expect(list.getByRole('columnheader', { name: 'Field' })).toBeTruthy();
    expect(list.getByText('Medical')).toBeTruthy();
    expect(list.getByText('Financial')).toBeTruthy();
    expect(names()).toEqual(before);
    fireEvent.click(screen.getByRole('button', { name: /^Staffing 1/ }));
    await settle();
    expect(counted()).toHaveLength(1);
  });

  it('adds up only the companies that were counted', async () => {
    refresh = (slugs) => ({
      ok: true,
      data: {
        companies: slugs.map((slug) => board(slug, 0, { openRoles: null, checkedAt: null })),
      },
    });
    open();
    await settle();
    expect(screen.getByText(/^52 open roles across 2 companies with recent counts/)).toBeTruthy();
  });

  it('reads nothing for a visitor and still lists every company', async () => {
    env.signedIn = false;
    open('/jobs/search?company=acme');
    expect(names()).toHaveLength(5);
    await settle();
    expect(env.fetch).not.toHaveBeenCalled();
    expect(screen.getByText('Sign in to count their open roles.')).toBeTruthy();
  });

  it('filters by new roles, remote roles and platform', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'New this week' }));
    expect(names()).toEqual(['Beacon Consulting']);
    fireEvent.click(screen.getByRole('button', { name: 'New this week' }));
    fireEvent.click(screen.getByRole('button', { name: 'Has remote roles' }));
    expect(names()).toEqual(['Civic Partners']);
    fireEvent.click(screen.getByRole('button', { name: 'Has remote roles' }));
    fireEvent.click(screen.getByRole('button', { name: /^Platform/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /ashby/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(names()).toEqual(['Echo Staffing']);
  });

  it('watches a company and lists only watched ones', async () => {
    toggleWatchlist([], 'echo');
    open('/jobs/search?watchlist=1&q=nothing');
    expect(await screen.findByText('No companies match.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search companies' }));
    await waitFor(() => expect(names()).toEqual(['Echo Staffing']));
    fireEvent.click(screen.getByRole('button', { name: 'Stop watching Echo Staffing' }));
    expect(await screen.findByText('You aren’t watching any companies yet.')).toBeTruthy();
  });

  it('leaves out the companies the member excluded, and says so', async () => {
    excluded = ['civic'];
    open();
    expect(await screen.findByText('1 company you excluded is left out.')).toBeTruthy();
    await waitFor(() => expect(names()[0]).toBe('Beacon Consulting'));
    expect(names()).toHaveLength(4);
    // Neither the totals nor the automatic counts include it.
    expect(screen.getByRole('button', { name: 'Consulting 2' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Government services 0' })).toBeTruthy();
    expect(screen.getByText(/^12 open roles across 1 company with recent counts/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Change' }).getAttribute('href')).toBe(
      '/jobs/settings/matching',
    );
    await settle();
    expect(counted().flatMap(({ companies }) => companies)).not.toContain('civic');
  });

  it('still opens an excluded company from a link', async () => {
    excluded = ['civic'];
    open('/jobs/search?company=civic');
    expect(await screen.findByRole('complementary', { name: 'Civic Partners' })).toBeTruthy();
  });

  it('keeps every character typed quickly', async () => {
    open();
    const search = screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search companies' });
    for (const text of ['b', 'be', 'bea', 'beac'])
      fireEvent.change(search, { target: { value: text } });
    expect(search.value).toBe('beac');
    await waitFor(() => expect(names()).toEqual(['Beacon Consulting']));
    expect(params().get('view')).toBe('companies');
  });
});

describe('Companies & Jobs: one company', () => {
  it('shares a pending count between a selected employer and a visible batch', async () => {
    const { result } = renderHook(useOpeningCounts);
    await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => {
      const first = result.current.count(['acme']);
      const second = result.current.count(['echo', 'acme', 'echo']);
      await Promise.all([first, second]);
    });
    expect(counted().map(({ companies }) => companies)).toEqual([['acme'], ['echo']]);
    expect(result.current.counting.size).toBe(0);
  });

  it('fetches missing titles even when the weekly summary is fresh', async () => {
    detail = { company: board('beacon', 12), roles: [] };
    refresh = () => {
      detail = { company: board('beacon', 12), roles: [role('New engineer')] };
      return { ok: true, data: { companies: [detail.company] } };
    };
    open('/jobs/search?company=beacon');
    expect(await screen.findByRole('link', { name: /^New engineer/ })).toBeTruthy();
    expect(counted().filter((entry) => entry.companies.includes('beacon'))).toHaveLength(1);
  });

  it('shows its numbers, what it hires for and its titles, and saves one', async () => {
    detail = {
      company: board('beacon', 412, { newRoles: 3, roleMix: [{ label: 'Engineering', count: 9 }] }),
      roles: [role('Data Engineer', { remote: true }), role('Partner')],
    };
    open('/jobs/search?company=beacon');
    const panel = within(await screen.findByRole('complementary', { name: 'Beacon Consulting' }));
    expect(await panel.findByText('412')).toBeTruthy();
    expect(panel.getByText('Engineering')).toBeTruthy();
    expect(panel.getByText('and 403 in other areas')).toBeTruthy();
    expect(panel.getByText('Newest 2 of 412 roles')).toBeTruthy();
    expect(
      panel.getByRole('link', { name: 'See all 412 on their site' }).getAttribute('href'),
    ).toBe('https://job-boards.greenhouse.io/beacon');
    expect(panel.getByRole('link', { name: /^Data Engineer/ }).getAttribute('rel')).toContain(
      'noopener',
    );
    fireEvent.click(panel.getByRole('button', { name: 'Save Data Engineer to pipeline' }));
    const form = within(screen.getByRole('dialog', { name: 'Add a job' }));
    expect(form.getByLabelText<HTMLInputElement>(/^Role title/).value).toBe('Data Engineer');
    expect(form.getByLabelText<HTMLInputElement>(/^Company/).value).toBe('Beacon Consulting');
    expect(form.getByLabelText<HTMLInputElement>(/^Job link/).value).toBe(
      'https://jobs.test/Data%20Engineer',
    );
  });

  it('says so when the board does not answer, and lets the member count again', async () => {
    refresh = () => ({ ok: false, error: 'busy' });
    open('/jobs/search?company=acme');
    expect(await screen.findByText(/Their board didn’t answer/)).toBeTruthy();
    refresh = () => ({ ok: true, data: { companies: [board('acme', 77)] } });
    fireEvent.click(screen.getByRole('button', { name: 'Count now' }));
    await waitFor(() => expect(screen.getAllByText('77').length).toBeGreaterThan(0));
    expect(counted().filter(({ force }) => force)).toEqual([{ companies: ['acme'], force: true }]);
  });

  it('explains a platform that is taking no more requests', async () => {
    open('/jobs/search?company=acme');
    expect(await screen.findByText(/platform asked us to slow down/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Count now' })).toBeTruthy();
  });

  it('points to Job Companion for a site it does not read, and never asks for it', async () => {
    open('/jobs/search?company=delta&q=delta&view=companies');
    expect(await screen.findByText(/Turn on “Share open roles”/)).toBeTruthy();
    await settle();
    expect(counted()).toEqual([]);
  });

  it('offers the job boards for a company outside the directory', async () => {
    open('/jobs/search?company=Unknown%20Co');
    const panel = within(await screen.findByRole('complementary', { name: 'Overview' }));
    expect(panel.getByRole('heading', { name: 'Unknown Co' })).toBeTruthy();
    fireEvent.click(panel.getByRole('button', { name: 'Add a role here' }));
    expect(screen.getByLabelText<HTMLInputElement>(/^Company \*/).value).toBe('Unknown Co');
  });

  it('opens as a dialog on a phone and closes back to the list', async () => {
    env.wide = false;
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Acme' }));
    const dialog = screen.getByRole('dialog', { name: 'Acme' });
    const [close] = within(dialog).getAllByRole('button', { name: 'Close' });
    fireEvent.click(close!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(params().get('company')).toBeNull();
  });
});

describe('Companies & Jobs: open roles', () => {
  it('treats an older ?q= link as a role search and pages through the titles', async () => {
    found = { roles: [role('Kubernetes Engineer')], more: true };
    open('/jobs/search?q=Kubernetes');
    expect(await screen.findByRole('link', { name: /^Kubernetes Engineer/ })).toBeTruthy();
    expect(paths()).toContain('/api/jobs/openings?q=Kubernetes');
    fireEvent.click(screen.getByRole('button', { name: 'Show more roles' }));
    await waitFor(() => expect(paths()).toContain('/api/jobs/openings?q=Kubernetes&offset=60'));
    fireEvent.click(screen.getByRole('button', { name: 'Beacon Consulting' }));
    expect(params().get('company')).toBe('beacon');
    expect(params().get('view')).toBe('roles');
  });

  it('drops an excluded company from a page read before it was excluded', async () => {
    excluded = ['civic'];
    found = {
      roles: [role('Data Engineer'), role('Analyst', { companySlug: 'civic' })],
      more: false,
    };
    open('/jobs/search?view=roles');
    expect(await screen.findByRole('link', { name: /^Data Engineer/ })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('link', { name: /^Analyst/ })).toBeNull());
  });

  it('sends place, type and remote with the search', async () => {
    open('/jobs/search?view=roles&type=consulting');
    fireEvent.change(screen.getByRole('searchbox', { name: 'City or remote' }), {
      target: { value: 'Austin' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remote' }));
    await waitFor(() =>
      expect(paths()).toContain('/api/jobs/openings?place=Austin&type=consulting&remote=true'),
    );
    expect(await screen.findByText(/No collected title matches/)).toBeTruthy();
  });

  it('opens the same search on every job board', () => {
    open('/jobs/search?view=roles&q=C%2B%2B%20%26%20Go&place=Austin%2C%20TX');
    const href = (name: string) =>
      new URL(screen.getByRole('link', { name }).getAttribute('href') ?? '').searchParams;
    expect(href('LinkedIn').get('keywords')).toBe('C++ & Go');
    expect(href('LinkedIn').get('location')).toBe('Austin, TX');
    expect(href('Indeed').get('q')).toBe('C++ & Go');
  });
});

describe('Companies & Jobs: links', () => {
  it('opens the posting a link names and returns to the page', async () => {
    open('/jobs/search?job=job-9');
    expect(await screen.findByRole('dialog', { name: 'Posting job-9' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close posting' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('heading', { name: 'Companies & Jobs' })).toBeTruthy();
  });

  it('opens the form for a link that carries a posting, and drops it when closed', async () => {
    open('/jobs/search?url=https%3A%2F%2Fjobs.lever.co%2Facme%2F1');
    expect(screen.getByLabelText<HTMLInputElement>(/^Company \*/).value).toBe('Acme');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(params().has('url')).toBe(false);
  });
});
