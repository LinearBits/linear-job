/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Application, JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import {
  buildJobDiscoveryInsights,
  discoverySurfaceFromSearch,
  discoverySurfaceToSearchParams,
  JobDiscoveryInsights,
  JobDiscoveryTabs,
} from './JobDiscoverySurfaces';
import { DEFAULT_JOB_SEARCH_SIGNALS } from '@/store/user-prefs/jobSearchPrefs';
import { STRONG_FIT_SCORE } from '@jobs/shell/jobs/data/fitThresholds';
import { matchBand } from '@jobs/shell/hub/shared/hubUi';

const JOBS: JobSummary[] = [
  {
    id: 'j1',
    companyId: 'c1',
    companyName: 'Northstar',
    companySlug: 'northstar',
    source: 'direct',
    title: 'Platform Engineer',
    location: 'Remote',
    remote: true,
    workMode: 'remote',
    department: 'Engineering',
    salaryMin: 150000,
    salaryMax: 180000,
    salaryCurrency: 'USD',
    applyUrl: 'https://example.com/j1',
    status: 'active',
    ghostScore: 12,
    postedAt: '2026-07-27T00:00:00Z',
    firstSeenAt: '2026-07-27T00:00:00Z',
    lastSeenAt: '2026-07-28T00:00:00Z',
    lastChangedAt: '2026-07-27T00:00:00Z',
    companyLogoUrl: '',
  },
  {
    id: 'j2',
    companyId: 'c2',
    companyName: 'Harbor',
    companySlug: 'harbor',
    source: 'direct',
    title: 'Product Engineer',
    location: 'Chicago',
    remote: false,
    workMode: 'hybrid',
    department: 'Engineering',
    applyUrl: 'https://example.com/j2',
    status: 'active',
    ghostScore: 72,
    postedAt: '2026-06-01T00:00:00Z',
    firstSeenAt: '2026-06-01T00:00:00Z',
    lastSeenAt: '2026-07-01T00:00:00Z',
    lastChangedAt: '2026-06-01T00:00:00Z',
    companyLogoUrl: '',
  },
];

describe('job discovery surfaces', () => {
  it('maps the discovery panel query param to a workspace tab', () => {
    expect(discoverySurfaceFromSearch(new URLSearchParams())).toBe('jobs');
    expect(discoverySurfaceFromSearch(new URLSearchParams('panel=insights'))).toBe('insights');
    // Board settings moved to Profile → Jobs; an old link opens Browse.
    expect(discoverySurfaceFromSearch(new URLSearchParams('panel=settings'))).toBe('jobs');
    expect(discoverySurfaceFromSearch(new URLSearchParams('panel=unknown'))).toBe('jobs');

    const withFilters = new URLSearchParams('q=engineer');
    expect(discoverySurfaceToSearchParams(withFilters, 'insights').toString()).toBe(
      'q=engineer&panel=insights',
    );
    expect(discoverySurfaceToSearchParams(withFilters, 'jobs').toString()).toBe('q=engineer');
  });

  it('summarizes salary, freshness, risk, matches, and pipeline coverage', () => {
    const model = buildJobDiscoveryInsights(
      JOBS,
      {
        j1: { score: 82, matchedSkills: [], missingSkills: [] },
        j2: { score: 58, matchedSkills: [], missingSkills: [] },
      },
      new Map([['j1', {} as Application]]),
      Date.parse('2026-07-28T00:00:00Z'),
    );

    expect(model).toMatchObject({
      sampledJobs: 2,
      remoteJobs: 1,
      salaryDisclosed: 1,
      lowGhostRisk: 1,
      freshThisWeek: 1,
      freshAndCredible: 1,
      scoredJobs: 2,
      strongMatches: 1,
      averageMatch: 70,
      savedJobs: 1,
      workModes: { remote: 1, hybrid: 1, onSite: 0, unspecified: 0 },
    });
  });

  it('leaves unscored postings out of the fit average and shows no fit tile without a résumé', () => {
    const model = buildJobDiscoveryInsights(
      JOBS,
      {
        j1: { score: 82, matchedSkills: [], missingSkills: [] },
        // Nothing in the posting to compare: not a 0% fit.
        j2: { score: 0, verdict: 'Needs review', matchedSkills: [], missingSkills: [] },
      },
      new Map(),
      Date.parse('2026-07-28T00:00:00Z'),
    );
    expect(model).toMatchObject({ scoredJobs: 1, averageMatch: 82, strongMatches: 1 });

    render(
      <JobDiscoveryInsights
        jobs={JOBS}
        stats={null}
        matches={{}}
        applicationsByJob={new Map()}
        hasActiveResume={false}
        signals={DEFAULT_JOB_SEARCH_SIGNALS}
        onApplyPreset={vi.fn()}
      />,
    );
    expect(screen.queryByText('Strong fits')).toBeNull();
    expect(screen.queryByText('—')).toBeNull();
    cleanup();
  });

  it('counts strong fits from the same floor as the Strong fit verdict', () => {
    const model = buildJobDiscoveryInsights(
      JOBS,
      {
        j1: { score: STRONG_FIT_SCORE, matchedSkills: [], missingSkills: [] },
        j2: { score: STRONG_FIT_SCORE - 1, matchedSkills: [], missingSkills: [] },
      },
      new Map(),
      Date.parse('2026-07-28T00:00:00Z'),
    );
    expect(matchBand(STRONG_FIT_SCORE).verdict).toBe('Strong fit');
    expect(model.strongMatches).toBe(1);

    render(
      <JobDiscoveryInsights
        jobs={JOBS}
        stats={null}
        matches={{ j1: { score: STRONG_FIT_SCORE, matchedSkills: [], missingSkills: [] } }}
        applicationsByJob={new Map()}
        hasActiveResume
        signals={DEFAULT_JOB_SEARCH_SIGNALS}
        onApplyPreset={vi.fn()}
      />,
    );
    expect(screen.getByText(`Strong fits (${STRONG_FIT_SCORE}%+)`)).toBeTruthy();
    cleanup();
  });

  it('says when nothing on the page could be scored instead of scoring forever', () => {
    const props = {
      jobs: JOBS,
      stats: null,
      matches: {
        j1: { score: 0, verdict: 'Needs review', matchedSkills: [], missingSkills: [] },
      },
      applicationsByJob: new Map<string, Application>(),
      hasActiveResume: true,
      signals: DEFAULT_JOB_SEARCH_SIGNALS,
      onApplyPreset: vi.fn(),
    };
    const { rerender } = render(<JobDiscoveryInsights {...props} scoring />);
    expect(screen.getByText('Scoring this page')).toBeTruthy();
    rerender(<JobDiscoveryInsights {...props} scoring={false} />);
    expect(screen.getByText('No scored roles on this page')).toBeTruthy();
    expect(screen.queryByText('Scoring this page')).toBeNull();
    cleanup();
  });

  it('switches workspace tabs and applies an insight preset', () => {
    const onTab = vi.fn();
    const onPreset = vi.fn();
    const { rerender } = render(<JobDiscoveryTabs value="jobs" onChange={onTab} />);

    fireEvent.click(screen.getByRole('tab', { name: 'Insights' }));
    expect(onTab).toHaveBeenCalledWith('insights');

    rerender(
      <JobDiscoveryInsights
        jobs={JOBS}
        stats={{ activeTotal: 200, newToday: 8, updatedToday: 3, highGhost: 12 }}
        matches={{ j1: { score: 82, matchedSkills: [], missingSkills: [] } }}
        applicationsByJob={new Map()}
        hasActiveResume
        signals={DEFAULT_JOB_SEARCH_SIGNALS}
        onApplyPreset={onPreset}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Page pulse' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Signal coverage' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Work-mode mix' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Focus lanes' })).toBeTruthy();
    expect(screen.getAllByText('Salary disclosed')).toHaveLength(1);
    expect(screen.queryByText('Remote ready')).toBeNull();
    expect(screen.getByText(/200 open across Jobs/)).toBeTruthy();
    expect(screen.queryByText('8 new today')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Fresh & credible/ }));
    expect(onPreset).toHaveBeenCalledWith({
      freshness: '7',
      ghostRisk: 'fresh',
      sort: 'fresh',
    });
  });

  it('leaves an empty signal bar empty and points hidden signals at Profile → Jobs', () => {
    const { rerender } = render(
      <JobDiscoveryInsights
        jobs={[JOBS[1]!]}
        stats={null}
        matches={{}}
        applicationsByJob={new Map()}
        hasActiveResume={false}
        signals={{
          ...DEFAULT_JOB_SEARCH_SIGNALS,
          match: false,
          freshness: false,
          ghostRisk: false,
        }}
        onApplyPreset={vi.fn()}
      />,
    );
    const row = screen.getByText('Salary disclosed').parentElement!;
    expect(row.textContent).toContain('0%');
    expect((row.querySelector('span[style]') as HTMLElement).style.width).toBe('0%');

    rerender(
      <JobDiscoveryInsights
        jobs={JOBS}
        stats={null}
        matches={{}}
        applicationsByJob={new Map()}
        hasActiveResume={false}
        signals={{ salary: false, match: false, freshness: false, ghostRisk: false }}
        onApplyPreset={vi.fn()}
      />,
    );
    expect(screen.getByText('Signals hidden — turn them on in Profile → Jobs.')).toBeTruthy();
  });
});
