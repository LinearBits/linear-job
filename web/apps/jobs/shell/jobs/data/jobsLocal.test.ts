import { describe, expect, it } from 'vitest';
import { localJobsPage } from './jobsLocal';

describe('local jobs catalog filtering', () => {
  it('puts flagged jobs last under every sort before paging, preserving other rows', () => {
    const job = localJobsPage({ sort: 'salary' }).jobs[0]!;
    const original = job.firstSeenAt;
    const sorts = [
      'fresh',
      'posted',
      'salary',
      'match',
      'company',
      'ghost',
      'distance',
      'relevance',
    ] as const;
    const orders = sorts.map((sort) =>
      localJobsPage({ sort })
        .jobs.filter((row) => row.id !== job.id)
        .map((row) => row.id),
    );
    try {
      // Exceeds the 90-day live-confirmed evergreen ceiling, flagging the role ineligible.
      job.firstSeenAt = new Date(Date.now() - 91 * 86_400_000).toISOString();
      for (const [index, sort] of sorts.entries()) {
        const page = localJobsPage({ sort });
        expect(page.jobs.at(-1)?.id).toBe(job.id);
        expect(page.jobs.slice(0, -1).map((row) => row.id)).toEqual(orders[index]);
        expect(localJobsPage({ sort, limit: 1 }).jobs[0]?.id).not.toBe(job.id);
        expect(localJobsPage({ sort, limit: 1, offset: page.total - 1 }).jobs[0]?.id).toBe(job.id);
      }
    } finally {
      job.firstSeenAt = original;
    }
  });

  it('returns real facet values for the preview catalog', () => {
    const page = localJobsPage();

    expect(page.facets?.sources).toEqual(['local']);
    expect(page.facets?.workModes).toEqual(['hybrid', 'on_site', 'remote']);
    expect(page.facets?.employmentTypes).toEqual(['full_time']);
    expect(page.facets?.seniorities).toEqual(['Mid-level', 'Senior']);
    expect(page.facets?.salaryCurrencies).toEqual(['USD']);
    expect(page.facets?.benefits).toContain('Health insurance');
    expect(page.facets?.industries).toEqual([
      'Design software',
      'Financial technology',
      'Productivity software',
    ]);
  });

  it('honors advanced facets, exclusions, and salary sorting', () => {
    expect(localJobsPage({ workMode: 'hybrid' }).jobs.map(({ id }) => id)).toEqual([
      'local-figma-platform',
    ]);
    expect(localJobsPage({ benefits: ['Equity'] }).jobs.map(({ id }) => id)).toEqual([
      'local-stripe-backend',
    ]);
    expect(localJobsPage({ sponsorship: 'false' }).jobs.map(({ id }) => id)).toEqual([
      'local-notion-data',
    ]);
    expect(localJobsPage({ salaryMin: 200_000 }).jobs.map(({ id }) => id)).toEqual([
      'local-stripe-backend',
    ]);
    expect(
      localJobsPage({ excludedCompanies: ['Stripe'] }).jobs.some(
        ({ id }) => id === 'local-stripe-backend',
      ),
    ).toBe(false);
    expect(localJobsPage({ sort: 'salary' }).jobs[0]?.id).toBe('local-stripe-backend');
  });

  it('matches benefits disjunctively, mirroring the server filter', () => {
    const ids = localJobsPage({ benefits: ['Equity', 'Commuter benefits'] }).jobs.map(
      ({ id }) => id,
    );
    expect(ids).toEqual(expect.arrayContaining(['local-stripe-backend', 'local-notion-data']));
    expect(ids).toHaveLength(2);
  });

  it('keeps preview freshness relative to the current day', () => {
    expect(localJobsPage({ postedWithinDays: 1 }).jobs.map(({ id }) => id)).toContain(
      'local-stripe-backend',
    );
    expect(localJobsPage({ changedWithinDays: 1 }).jobs.length).toBeGreaterThan(0);
  });

  it('ignores blank and partial company exclusions', () => {
    const total = localJobsPage().total;

    expect(localJobsPage({ excludedCompanies: ['   '] }).total).toBe(total);
    expect(localJobsPage({ excludedCompanies: ['Str'] }).total).toBe(total);
    expect(
      localJobsPage({ excludedCompanies: ['stripe'] }).jobs.some(
        ({ id }) => id === 'local-stripe-backend',
      ),
    ).toBe(false);
  });

  it('returns disjunctive facets so users can switch a selected value', () => {
    const page = localJobsPage({ workMode: 'remote' });

    expect(
      page.jobs.every(
        ({ workMode, remote }) => (workMode ?? (remote ? 'remote' : 'on_site')) === 'remote',
      ),
    ).toBe(true);
    expect(page.facets?.workModes).toEqual(['hybrid', 'on_site', 'remote']);
  });

  it('returns filter-aware department facet counts', () => {
    const unfiltered = localJobsPage();
    expect(unfiltered.facets?.counts?.departments?.Engineering).toBeGreaterThan(0);
    expect(unfiltered.facets?.counts?.departments?.Security).toBeGreaterThan(0);

    const remoteOnly = localJobsPage({ workMode: 'remote' });
    expect(remoteOnly.facets?.counts?.departments?.Engineering).toBeGreaterThan(0);
    // Department counts ignore the department filter itself (disjunctive).
    const departmentSelected = localJobsPage({
      workMode: 'remote',
      department: 'Engineering',
    });
    expect(departmentSelected.facets?.counts?.departments).toEqual(
      remoteOnly.facets?.counts?.departments,
    );
    // Another filter shrinks sibling dimension counts.
    expect(remoteOnly.facets?.counts?.departments?.Engineering).toBeLessThanOrEqual(
      unfiltered.facets?.counts?.departments?.Engineering ?? 0,
    );
  });

  it('excludes unknown salaries and supports relevance and page-independent facets', () => {
    expect(localJobsPage({ salaryMin: 0 }).jobs.map(({ id }) => id)).toEqual([
      'local-stripe-backend',
    ]);
    expect(localJobsPage({ q: 'Backend Engineer', sort: 'relevance' }).jobs[0]?.id).toBe(
      'local-datadog-backend',
    );

    const page = localJobsPage({ limit: 1, offset: 1 });
    expect(page.jobs).toHaveLength(1);
    expect(page.total).toBeGreaterThan(1);
    expect(page.facets?.workModes).toEqual(['hybrid', 'on_site', 'remote']);
  });

  it('keeps far-away remote roles out of a radius search unless Remote is on', () => {
    // A 1 km circle in the open Atlantic holds no geocoded role.
    const near = { lat: 0, lng: -30, radiusKm: 1 };
    expect(localJobsPage(near).jobs).toEqual([]);
    const remote = localJobsPage({ ...near, remote: 'true' });
    expect(remote.jobs.length).toBeGreaterThan(0);
    expect(remote.jobs.every((job) => job.remote)).toBe(true);
  });
});
