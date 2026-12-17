/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { Application, JobsPage, JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import { resetJobSearchPrefs, updateJobSearchPrefs } from '@/store/user-prefs/jobSearchPrefs';
import type { NearbyPlace } from './nearbyLocation';

const mockSetCountry = vi.fn();
vi.mock('@jobs/store/jobsWorkspace', () => ({
  useWorkspace: () => ({ setCountry: mockSetCountry }),
  jobsCountrySource: () => 'auto',
}));

const mockRequestNearby = vi.fn();
const nearbyStub = {
  status: 'idle' as const,
  place: null as NearbyPlace | null,
  label: null as string | null,
  message: null as string | null,
  requestNearby: (...args: unknown[]) => mockRequestNearby(...args),
  clear: vi.fn(),
  isNearMeActive: () => false,
};
vi.mock('./useNearbyLocation', () => ({
  useNearbyLocation: () => nearbyStub,
}));
vi.mock('./nearbyLocation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./nearbyLocation')>()),
  searchLocations: vi.fn().mockResolvedValue([]),
}));
vi.mock('@jobs/shell/jobs/data/featuresApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@jobs/shell/jobs/data/featuresApi')>()),
  listCountryFacets: vi.fn().mockResolvedValue([]),
}));

import { EMPTY_JOBS_FILTER, JobsBoard } from './JobsBoard';
import { searchLocations } from './nearbyLocation';
import type { JobsFilterState } from './jobsFilterConstants';

const FACETS: NonNullable<JobsPage['facets']> = {
  sources: [],
  departments: [],
  workModes: [],
  employmentTypes: [],
  seniorities: [],
  salaryCurrencies: [],
  benefits: [],
  industries: [],
  companySizes: [],
  applicationChannels: [],
};

function board(props: Partial<React.ComponentProps<typeof JobsBoard>> = {}) {
  const onFilter = props.onFilter ?? vi.fn();
  const rendered = render(
    <MemoryRouter>
      <JobsBoard
        jobs={[]}
        stats={null}
        roleCounts={null}
        loading={false}
        filter={EMPTY_JOBS_FILTER}
        sources={[]}
        departments={[]}
        facets={FACETS}
        total={0}
        page={1}
        totalPages={1}
        pageSize={20}
        error={null}
        matches={{}}
        hasActiveResume={false}
        applicationsByJob={new Map<string, Application>()}
        canSave
        onPageChange={vi.fn()}
        onRetry={vi.fn()}
        onOpen={vi.fn()}
        onSave={vi.fn()}
        {...props}
        onFilter={onFilter}
      />
    </MemoryRouter>,
  );
  return { ...rendered, onFilter };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  resetJobSearchPrefs();
});

afterEach(() => {
  cleanup();
});

describe('JobsBoard saved discovery defaults', () => {
  it('does not present the catalog count or duplicate filter chips for a filtered result', () => {
    board({
      jobs: [
        {
          id: 'one',
          title: 'Data engineer',
          companyName: 'Example',
          companySlug: 'example',
          location: 'Remote',
          source: 'greenhouse',
          firstSeenAt: new Date().toISOString(),
          status: 'active',
          ghostScore: 8,
        } as JobSummary,
      ],
      total: 1,
      stats: { activeTotal: 44, newToday: 12, highGhost: 0, updatedToday: 0 },
      filter: { ...EMPTY_JOBS_FILTER, workMode: 'remote', employmentType: 'full_time' },
    });
    expect(screen.getByRole('button', { name: 'Job type: Full-time' })).toBeTruthy();
    expect(screen.queryByText('12 new today')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Applied job filters' })).toBeNull();
  });

  it('offers precise next steps from an empty nearby search without removing unrelated filters', () => {
    const filter: JobsFilterState = {
      ...EMPTY_JOBS_FILTER,
      seniority: 'senior',
      location: 'Chicago',
      nearLat: 41.88,
      nearLng: -87.63,
      radiusMi: 25,
      sort: 'distance',
    };
    const { onFilter } = board({ filter });
    fireEvent.click(screen.getByRole('button', { name: 'Widen search radius' }));
    expect(onFilter).toHaveBeenLastCalledWith({ ...filter, radiusMi: 50 });
    fireEvent.click(screen.getByRole('button', { name: 'Search remote roles' }));
    expect(onFilter).toHaveBeenLastCalledWith({
      ...filter,
      location: '',
      nearLat: null,
      nearLng: null,
      workMode: 'remote',
      sort: 'fresh',
    });
  });

  // `hasActiveResume` is false on the first commit because the résumé fetch is
  // still in flight — latching then would drop a saved "Best match" default.
  it('applies a saved Best match default once résumé selection resolves', async () => {
    updateJobSearchPrefs({ view: 'grid', defaultSort: 'match' });
    const onFilter = vi.fn();
    const { rerender } = board({ onFilter });

    expect(onFilter).not.toHaveBeenCalled();

    rerender(
      <MemoryRouter>
        <JobsBoard
          jobs={[]}
          stats={null}
          roleCounts={null}
          loading={false}
          filter={EMPTY_JOBS_FILTER}
          sources={[]}
          departments={[]}
          facets={FACETS}
          total={0}
          page={1}
          totalPages={1}
          pageSize={20}
          error={null}
          matches={{}}
          hasActiveResume
          matchSelectionResolved
          applicationsByJob={new Map<string, Application>()}
          canSave
          onFilter={onFilter}
          onPageChange={vi.fn()}
          onRetry={vi.fn()}
          onOpen={vi.fn()}
          onSave={vi.fn()}
        />
      </MemoryRouter>,
    );

    await waitFor(() =>
      expect(onFilter).toHaveBeenCalledWith(expect.objectContaining({ sort: 'match' })),
    );
  });

  it('keeps a saved non-match default applying on mount', async () => {
    updateJobSearchPrefs({ view: 'grid', defaultSort: 'salary' });
    const onFilter = vi.fn();
    board({ onFilter });

    await waitFor(() =>
      expect(onFilter).toHaveBeenCalledWith(expect.objectContaining({ sort: 'salary' })),
    );
  });
});

describe('JobsBoard Near me origin', () => {
  // A coords-only place means reverse geocoding failed; the previously typed
  // city must not stay ANDed with the new GPS radius origin.
  it('drops stale location text when only coordinates resolve', async () => {
    mockRequestNearby.mockResolvedValue({
      filterQuery: '',
      label: 'Your location',
      city: '',
      region: '',
      country: '',
      latitude: 41.88,
      longitude: -87.63,
    });
    const onFilter = vi.fn();
    const filter: JobsFilterState = { ...EMPTY_JOBS_FILTER, location: 'Austin' };
    board({ filter, onFilter });

    fireEvent.click(screen.getByRole('button', { name: 'Near me' }));

    await waitFor(() =>
      expect(onFilter).toHaveBeenCalledWith(
        expect.objectContaining({
          location: '',
          nearLat: 41.88,
          nearLng: -87.63,
          sort: 'distance',
        }),
      ),
    );
  });

  it('keeps a resolved city name as the location filter', async () => {
    mockRequestNearby.mockResolvedValue({
      filterQuery: 'Chicago, IL',
      label: 'Chicago, IL',
      city: 'Chicago',
      region: 'IL',
      country: 'United States',
      latitude: 41.88,
      longitude: -87.63,
    });
    const onFilter = vi.fn();
    board({ filter: { ...EMPTY_JOBS_FILTER, location: 'Austin' }, onFilter });

    fireEvent.click(screen.getByRole('button', { name: 'Near me' }));

    await waitFor(() =>
      expect(onFilter).toHaveBeenCalledWith(
        expect.objectContaining({ location: 'Chicago, IL', sort: 'distance' }),
      ),
    );
  });

  // The saved-search strip hides until a search exists, so the deck's button is
  // the only way to save the first one.
  it('opens the save-search form from the deck even with no saved searches', () => {
    const opened = vi.fn();
    window.addEventListener('jobs-board:open-save-search', opened);
    try {
      board({ savedSearches: <span /> });
      fireEvent.click(screen.getByRole('button', { name: 'Save search' }));
      expect(opened).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('jobs-board:open-save-search', opened);
    }
  });

  it('toggles desktop quick-preview pane and fires 1-click AI Apply from it', () => {
    const onAIApply = vi.fn();
    board({
      total: 1,
      jobs: [
        {
          id: 'job-1',
          companyId: 'c1',
          companyName: 'Linear',
          companySlug: 'linear',
          companyLogoUrl: '',
          source: 'greenhouse',
          title: 'Staff Frontend Engineer',
          location: 'Remote',
          remote: true,
          department: 'Engineering',
          applyUrl: 'https://linear.app/jobs/1',
          status: 'active',
          ghostScore: 10,
          firstSeenAt: new Date().toISOString(),
          lastSeenAt: new Date().toISOString(),
          lastChangedAt: new Date().toISOString(),
        },
      ],
      onAIApply,
    });

    expect(screen.queryByRole('complementary', { name: 'Quick job preview' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'View options' }));
    fireEvent.click(screen.getByRole('button', { name: /^Quick preview pane/ }));
    const preview = screen.getByRole('complementary', { name: 'Quick job preview' });
    expect(preview.textContent).toContain('Staff Frontend Engineer');

    fireEvent.click(within(preview).getByRole('button', { name: 'AI Apply' }));
    expect(onAIApply).toHaveBeenCalledWith(expect.objectContaining({ id: 'job-1' }));
  });

  it('offers to drop one filter when a combination finds nothing', () => {
    const onFilter = vi.fn();
    board({
      onFilter,
      filter: { ...EMPTY_JOBS_FILTER, roles: ['backend'], seniority: 'senior' },
    });

    const way = screen.getByText('Or drop one filter:').parentElement!;
    fireEvent.click(within(way).getByRole('button', { name: 'Remove filter Senior' }));
    expect(onFilter).toHaveBeenLastCalledWith(
      expect.objectContaining({ roles: ['backend'], seniority: '' }),
    );
    fireEvent.click(within(way).getByRole('button', { name: 'Remove filter Backend' }));
    expect(onFilter).toHaveBeenLastCalledWith(
      expect.objectContaining({ roles: [], seniority: 'senior' }),
    );
  });

  it('says which slice of the results a page shows', () => {
    board({
      total: 95,
      page: 2,
      totalPages: 4,
      pageSize: 30,
      jobs: [
        {
          id: 'job-1',
          companyId: 'c1',
          companyName: 'Linear',
          companySlug: 'linear',
          companyLogoUrl: '',
          source: 'greenhouse',
          title: 'Staff Frontend Engineer',
          location: 'Remote',
          remote: true,
          department: 'Engineering',
          applyUrl: 'https://linear.app/jobs/1',
          status: 'active',
          ghostScore: 10,
          firstSeenAt: '2026-11-01T00:00:00Z',
          lastSeenAt: '2026-11-10T00:00:00Z',
          lastChangedAt: '2026-11-10T00:00:00Z',
        },
      ],
    });
    expect(screen.getByText('Showing 31–60 of 95 roles')).toBeTruthy();
  });

  it('toggles the + Remote pill for a location filter and hides it on onsite workMode', () => {
    const first = board({ filter: { ...EMPTY_JOBS_FILTER, location: 'Austin, TX' } });

    const toggle = screen.getByRole('button', { name: '+ Remote' });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(toggle);
    expect(first.onFilter).toHaveBeenLastCalledWith(
      expect.objectContaining({ location: 'Austin, TX', includeRemote: false }),
    );

    first.unmount();
    board({ filter: { ...EMPTY_JOBS_FILTER, location: 'Austin, TX', workMode: 'on_site' } });
    expect(screen.queryByRole('button', { name: '+ Remote' })).toBeNull();
  });

  it('drops radius origin when selecting a global country place in LocationAutocomplete', async () => {
    vi.mocked(searchLocations).mockResolvedValueOnce([
      {
        id: 'uk',
        place: {
          filterQuery: 'United Kingdom',
          label: 'United Kingdom',
          city: '',
          region: '',
          country: 'United Kingdom',
          kind: 'country',
          latitude: 54.0,
          longitude: -2.0,
        },
        detail: 'Country',
      },
    ]);
    const onFilter = vi.fn();
    board({
      filter: {
        ...EMPTY_JOBS_FILTER,
        location: 'Austin, TX',
        nearLat: 30.27,
        nearLng: -97.74,
        sort: 'distance',
      },
      onFilter,
    });

    const input = screen.getByLabelText('Filter by location');
    fireEvent.focus(input);
    const option = await screen.findByRole('option', { name: /United Kingdom/i });
    fireEvent.mouseDown(within(option).getByRole('button'));

    expect(onFilter).toHaveBeenLastCalledWith(
      expect.objectContaining({
        location: 'United Kingdom',
        nearLat: null,
        nearLng: null,
        sort: 'fresh',
      }),
    );
  });
});
