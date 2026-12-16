/**
 * @vitest-environment happy-dom
 */
import { describe, expect, it } from 'vitest';
import type { JobSearchQuery } from '@jobs/shell/jobs/data/jobsApi';
import {
  jobsFilterToSearchParams,
  SAVED_SEARCH_ROUTE_KEYS,
  resolveInitialJobsFilter,
  resultsPageFromSearch,
  savedFilterToBoardFilter,
  withResultsPage,
} from './jobSearchRouteState';
import { countActiveFilters, EMPTY_JOBS_FILTER } from './jobsFilterConstants';

const advancedFilter = {
  ...EMPTY_JOBS_FILTER,
  query: 'platform engineer',
  roles: ['backend' as const, 'devops' as const],
  company: 'Linear',
  location: 'Chicago',
  department: 'Engineering',
  workMode: 'hybrid' as const,
  employmentType: 'full_time' as const,
  seniority: 'Senior',
  salaryMin: 140000,
  salaryMax: 220000,
  salaryCurrency: 'USD',
  sponsorship: 'true' as const,
  benefits: ['Equity', 'Health insurance'],
  industry: 'Software',
  companySize: '51-200',
  applicationChannel: 'internal' as const,
  postedWithinDays: '7' as const,
  skills: ['Go', 'React'],
  excludedCompanies: ['Acme'],
  excludedSkills: ['COBOL'],
  freshness: '3' as const,
  ghostRisk: 'fresh' as const,
  matchFloor: '60' as const,
  sort: 'salary' as const,
  nearLat: 41.88,
  nearLng: -87.63,
  radiusMi: 50 as const,
};

describe('advanced job search contract', () => {
  it('maps durable saved searches into every board filter', () => {
    const saved: JobSearchQuery = {
      q: advancedFilter.query,
      roles: advancedFilter.roles,
      company: advancedFilter.company,
      location: advancedFilter.location,
      department: advancedFilter.department,
      workMode: advancedFilter.workMode,
      employmentType: advancedFilter.employmentType,
      seniority: advancedFilter.seniority,
      salaryMin: advancedFilter.salaryMin,
      salaryMax: advancedFilter.salaryMax,
      salaryCurrency: advancedFilter.salaryCurrency,
      sponsorship: advancedFilter.sponsorship,
      benefits: advancedFilter.benefits,
      industry: advancedFilter.industry,
      companySize: advancedFilter.companySize,
      applicationChannel: advancedFilter.applicationChannel,
      postedWithinDays: 7,
      skills: advancedFilter.skills,
      excludedCompanies: advancedFilter.excludedCompanies,
      excludedSkills: advancedFilter.excludedSkills,
      changedWithinDays: 3,
      ghostRisk: advancedFilter.ghostRisk,
      matchFloor: 60,
      sort: advancedFilter.sort,
    };

    expect({ ...EMPTY_JOBS_FILTER, ...savedFilterToBoardFilter(saved) }).toMatchObject({
      ...advancedFilter,
      nearLat: null,
      nearLng: null,
      radiusMi: 50,
    });
  });

  it('round-trips advanced filters through the canonical URL and leaves alert links to the route', () => {
    const params = jobsFilterToSearchParams(
      new URLSearchParams('savedSearch=s1&unsubscribe=1&keep=1'),
      advancedFilter,
    );

    // The search route clears these once the saved search has loaded; the
    // board's startup writes must not cancel a link that is still loading.
    expect(SAVED_SEARCH_ROUTE_KEYS).toEqual(['savedSearch', 'unsubscribe']);
    expect(params.get('savedSearch')).toBe('s1');
    expect(params.get('unsubscribe')).toBe('1');
    expect(params.get('keep')).toBe('1');
    expect(params.get('benefits')).toBe('Equity,Health insurance');
    expect(params.get('excludeCompanies')).toBe('Acme');
    expect(params.get('role')).toBe('backend,devops');
    expect(resolveInitialJobsFilter(`?${params.toString()}`)).toMatchObject(advancedFilter);
  });

  it('keeps an explicit return to the default sort or work mode in the URL', () => {
    const fresh = jobsFilterToSearchParams(new URLSearchParams('sort=salary&workMode=remote'), {
      ...EMPTY_JOBS_FILTER,
      sort: 'fresh',
      workMode: '',
    });
    expect(fresh.get('sort')).toBe('fresh');
    expect(fresh.get('workMode')).toBe('any');
    expect(resolveInitialJobsFilter(`?${fresh}`)).toMatchObject({ sort: 'fresh', workMode: '' });
    // …and that choice outlasts a reload over a saved search's default mode.
    expect(resolveInitialJobsFilter(`?${fresh}`, { workMode: 'remote' }).workMode).toBe('');
    expect(jobsFilterToSearchParams(new URLSearchParams(), EMPTY_JOBS_FILTER).has('sort')).toBe(
      false,
    );
    // Clearing a name search drops its automatic relevance order quietly.
    expect(
      jobsFilterToSearchParams(new URLSearchParams('sort=relevance'), EMPTY_JOBS_FILTER).has(
        'sort',
      ),
    ).toBe(false);
  });

  it('counts a market (country) filter so Clear all offers to remove it', () => {
    expect(countActiveFilters({ ...EMPTY_JOBS_FILTER, country: 'Germany' })).toBe(1);
  });

  it('ranks a search link by relevance unless it names an order', () => {
    expect(resolveInitialJobsFilter('?q=Stripe').sort).toBe('relevance');
    expect(resolveInitialJobsFilter('?q=Stripe&sort=fresh').sort).toBe('fresh');
    const params = jobsFilterToSearchParams(new URLSearchParams('q=Stripe&sort=relevance'), {
      ...EMPTY_JOBS_FILTER,
      query: 'Stripe',
      sort: 'fresh',
    });
    expect(resolveInitialJobsFilter(`?${params}`).sort).toBe('fresh');
  });

  it('whole-numbers salary bounds and drops saved values the board cannot show', () => {
    expect(resolveInitialJobsFilter('?salaryMin=150000.7&salaryMax=9999999999')).toMatchObject({
      salaryMin: 150000,
      salaryMax: 2_147_483_647,
    });
    expect(
      savedFilterToBoardFilter({
        matchFloor: 70,
        sort: 'bogus' as never,
        postedWithinDays: 2 as never,
        changedWithinDays: 7,
      }),
    ).toEqual({ freshness: '7' });
  });

  it('restores saved eligibility and pay filters, explicit off values included', () => {
    expect(
      savedFilterToBoardFilter({
        sponsorship: 'not_false',
        eligibleOnly: false,
        excludeClearance: true,
        payTransparency: 'disclosed',
      }),
    ).toEqual({
      sponsorship: 'not_false',
      eligibleOnly: false,
      excludeClearance: true,
      payTransparency: 'disclosed',
    });
    expect(savedFilterToBoardFilter({ sponsorship: 'any', excludeClearance: false })).toEqual({
      sponsorship: 'any',
      excludeClearance: false,
    });
  });

  it('normalizes legacy remote-only URLs when a canonical work mode is present', () => {
    expect(resolveInitialJobsFilter('?remote=true&workMode=remote')).toMatchObject({
      remoteOnly: false,
      workMode: 'remote',
    });
  });

  it('preserves custom radius links and saved searches', () => {
    expect(savedFilterToBoardFilter({ radiusKm: 80 }).radiusMi).toBe(50);
    expect(savedFilterToBoardFilter({ radiusKm: 100 }).radiusMi! * 1.60934).toBeCloseTo(100);
    expect(
      resolveInitialJobsFilter('?lat=41.9&lng=-87.6&radiusKm=200').radiusMi * 1.60934,
    ).toBeCloseTo(200);
  });

  it('keeps only known tech roles from a role link, in display order', () => {
    expect(resolveInitialJobsFilter('?role=qa,other,backend').roles).toEqual(['backend', 'qa']);
    expect(resolveInitialJobsFilter('?q=go').roles).toEqual([]);
  });

  it('round-trips multi-select job types, contract subtypes, and hourly pay through URLs and saved searches', () => {
    const multi = {
      ...EMPTY_JOBS_FILTER,
      employmentType: '' as const,
      employmentTypes: ['contract' as const, 'part_time' as const],
      contractTypes: ['w2' as const, 'c2c' as const],
      payPeriod: 'hour' as const,
      payUnit: 'hour' as const,
      salaryMin: 80,
      salaryMax: 120,
    };
    const params = jobsFilterToSearchParams(new URLSearchParams(), multi);
    expect(params.get('employmentType')).toBe('contract,part_time');
    expect(params.get('contractTypes')).toBe('w2,c2c');
    expect(params.get('payPeriod')).toBe('hour');
    expect(params.get('payUnit')).toBe('hour');
    expect(resolveInitialJobsFilter(`?${params.toString()}`)).toMatchObject(multi);
    expect(
      savedFilterToBoardFilter({
        employmentTypes: ['contract', 'part_time'],
        contractTypes: ['w2', 'c2c'],
        payPeriod: 'hour',
        payUnit: 'hour',
        salaryMin: 80,
      }),
    ).toMatchObject({
      employmentType: '',
      employmentTypes: ['contract', 'part_time'],
      contractTypes: ['w2', 'c2c'],
      payPeriod: 'hour',
      payUnit: 'hour',
      salaryMin: 80,
    });
  });
});

describe('results page in the URL', () => {
  it('reads a sane page and writes page 1 as no param', () => {
    expect(resultsPageFromSearch('?page=4&q=go')).toBe(4);
    expect(resultsPageFromSearch('')).toBe(1);
    expect(resultsPageFromSearch('?page=0')).toBe(1);
    expect(resultsPageFromSearch('?page=-2')).toBe(1);
    expect(resultsPageFromSearch('?page=abc')).toBe(1);
    expect(resultsPageFromSearch('?page=99999999')).toBe(1);
    expect(withResultsPage(new URLSearchParams('q=go'), 3).toString()).toBe('q=go&page=3');
    expect(withResultsPage(new URLSearchParams('q=go&page=3'), 1).toString()).toBe('q=go');
  });

  it('drops the page when the search changes', () => {
    const next = jobsFilterToSearchParams(new URLSearchParams('page=5&job=j1'), {
      ...EMPTY_JOBS_FILTER,
      query: 'rust',
    });
    expect(next.get('page')).toBeNull();
    expect(next.get('job')).toBe('j1');
    expect(next.get('q')).toBe('rust');
  });
});
