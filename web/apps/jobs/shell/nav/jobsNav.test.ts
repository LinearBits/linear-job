import { describe, expect, it } from 'vitest';
import {
  isNavActive,
  JOBS_DESTINATIONS,
  JOBS_WORKSPACES,
  jobsPageTitle,
  jobsRouteHasTour,
  resolveJobsRoute,
  visibleWorkspaces,
  workspaceHref,
} from './jobsNav';

const pages = JOBS_WORKSPACES.flatMap((workspace) => workspace.pages);

describe('JOBS_WORKSPACES', () => {
  it('lists each workspace’s pages in header order', () => {
    expect(
      JOBS_WORKSPACES.map((workspace) => [workspace.label, workspace.pages.map((page) => page.to)]),
    ).toEqual([
      ['Home', ['/jobs']],
      [
        'Pipeline',
        [
          '/jobs/pipeline',
          '/jobs/pipeline/follow-ups',
          '/jobs/pipeline/inbox',
          '/jobs/pipeline/interviews',
          '/jobs/pipeline/network',
          '/jobs/work-search',
        ],
      ],
      ['Find jobs', ['/jobs/search', '/jobs/market']],
      ['Apply Kit', ['/jobs/resumes', '/jobs/apply/profile', '/jobs/apply/ai']],
      ['Hiring', ['/jobs/employer']],
    ]);
  });

  it('marks the members-only pages', () => {
    expect(pages.filter((page) => page.requiresAuth).map((page) => page.id)).toEqual([
      'follow-ups',
      'inbox',
      'interviews',
      'writing-kit',
      'ai-apply',
      'employer',
    ]);
  });

  it('gives every module page its flag', () => {
    expect(Object.fromEntries(pages.map((page) => [page.id, page.flag]))).toEqual({
      home: undefined,
      search: undefined,
      market: 'jobs_market',
      tracker: undefined,
      'follow-ups': undefined,
      inbox: 'jobs_inbox',
      interviews: 'jobs_interviews',
      'work-search': undefined,
      network: undefined,
      'ai-apply': 'jobs_ai_apply',
      resumes: 'jobs_resumes',
      'writing-kit': 'jobs_writing_kit',
      employer: 'jobs_hiring',
    });
  });
});

describe('isNavActive', () => {
  it('matches an index page exactly and the rest by prefix, children and sub-routes included', () => {
    const home = pages.find((page) => page.id === 'home')!;
    expect(isNavActive(home, '/jobs')).toBe(true);
    expect(isNavActive(home, '/jobs/search')).toBe(false);
    const search = pages.find((page) => page.id === 'search')!;
    expect(isNavActive(search, '/jobs/search/')).toBe(true);

    const interviews = pages.find((page) => page.id === 'interviews')!;
    expect(isNavActive(interviews, '/jobs/pipeline/scheduler')).toBe(true);
    const kit = pages.find((page) => page.id === 'writing-kit')!;
    expect(isNavActive(kit, '/jobs/apply/templates?family=email')).toBe(true);
  });
});

describe('jobsRouteHasTour', () => {
  it('keeps the page tour off setup, approval and missing pages', () => {
    const has = (path: string) => jobsRouteHasTour(resolveJobsRoute(path));
    expect(['/jobs', '/jobs/search', '/jobs/apply/ai', '/jobs/settings'].map(has)).toEqual(
      Array(4).fill(true),
    );
    expect(['/jobs/get-started', '/jobs/connect', '/jobs/nowhere'].map(has)).toEqual(
      Array(3).fill(false),
    );
  });
});

describe('resolveJobsRoute', () => {
  it('finds the workspace, page and open leaf', () => {
    const scheduler = resolveJobsRoute('/jobs/pipeline/scheduler');
    expect([scheduler.workspace?.id, scheduler.page.id, scheduler.leaf?.label]).toEqual([
      'pipeline',
      'interviews',
      'Scheduler',
    ]);
    expect(scheduler.hue).toBe('amber');
    const letters = resolveJobsRoute('/jobs/apply/cover-letters');
    expect([letters.page.id, letters.leaf?.label]).toEqual(['writing-kit', 'Cover letters']);
  });

  it('names utility pages instead of falling back to Home', () => {
    const route = resolveJobsRoute('/jobs/legal/browser-extension-privacy');
    expect([route.workspace, route.page.label]).toEqual([null, 'Extension privacy policy']);
  });

  it('lights nothing on a page outside the nav', () => {
    for (const path of ['/jobs/nowhere', '/jobs/resume-parser/templates']) {
      expect(resolveJobsRoute(path)).toMatchObject({ workspace: null, page: null, hue: 'teal' });
      expect(jobsPageTitle(path)).toBe('Jobs');
    }
  });
});

describe('jobsPageTitle', () => {
  it.each([
    ['/jobs', 'Jobs'],
    ['/jobs/search', 'Companies & Jobs · Find jobs · Jobs'],
    ['/jobs/pipeline', 'Applications · Pipeline · Jobs'],
    ['/jobs/pipeline/inbox', 'Inbox · Pipeline · Jobs'],
    ['/jobs/pipeline/scheduler', 'Scheduler · Pipeline · Jobs'],
    ['/jobs/market', 'Salaries & offers · Find jobs · Jobs'],
    ['/jobs/market/salaries', 'Pay bands · Find jobs · Jobs'],
    ['/jobs/work-search', 'Work search · Pipeline · Jobs'],
    ['/jobs/apply/profile', 'Writing Kit · Apply Kit · Jobs'],
    ['/jobs/apply/cover-letters', 'Cover letters · Apply Kit · Jobs'],
    ['/jobs/settings', 'Settings · Jobs'],
    ['/jobs/settings/all', 'All settings · Jobs'],
    ['/jobs/settings/search', 'Search & board · Jobs'],
    ['/jobs/settings/pipeline', 'Pipeline & inbox · Jobs'],
    ['/jobs/settings/preferences', 'Display preferences · Jobs'],
    ['/jobs/get-started', 'Get started · Jobs'],
    ['/jobs/employer/candidates', 'Hiring Studio · Jobs'],
    ['/jobs/support/browser-extension', 'Extension support · Jobs'],
  ])('titles %s "%s"', (path, title) => {
    expect(jobsPageTitle(path)).toBe(title);
  });
});

describe('visibleWorkspaces', () => {
  it('drops a switched-off module’s pages and any workspace left empty', () => {
    const off = new Set(['jobs_market', 'jobs_inbox', 'jobs_hiring']);
    const shown = visibleWorkspaces(JOBS_WORKSPACES, (page) => !page.flag || !off.has(page.flag));
    expect(shown.map((workspace) => workspace.id)).toEqual([
      'home',
      'pipeline',
      'discover',
      'apply',
    ]);
    const discover = shown.find((workspace) => workspace.id === 'discover')!;
    expect(discover.pages.map((page) => page.id)).toEqual(['search']);
    const pipeline = shown.find((workspace) => workspace.id === 'pipeline')!;
    expect(pipeline.pages.map((page) => page.id)).not.toContain('inbox');
  });
});

describe('JOBS_DESTINATIONS', () => {
  it('names every place the way the header does, children and sub-routes included', () => {
    const labels = Object.fromEntries(JOBS_DESTINATIONS.map((place) => [place.to, place.label]));
    expect(labels).toMatchObject({
      '/jobs': 'Home',
      '/jobs/market': 'Find jobs · Salaries & offers',
      '/jobs/market/salaries': 'Salaries & offers · Pay bands',
      '/jobs/pipeline/inbox': 'Pipeline · Inbox',
      '/jobs/pipeline/scheduler': 'Interviews · Scheduler',
      '/jobs/apply/kits': 'Writing Kit · Application kits',
      '/jobs/employer': 'Hiring Studio',
      '/jobs/settings': 'Settings',
    });
    expect(new Set(JOBS_DESTINATIONS.map((place) => place.id)).size).toBe(JOBS_DESTINATIONS.length);
    // A page with children is reached through them, not twice.
    expect(JOBS_DESTINATIONS.filter((place) => place.to === '/jobs/apply/profile')).toHaveLength(1);
  });

  it('matches on the workspace and page names as well as their keywords', () => {
    const workSearch = JOBS_DESTINATIONS.find((place) => place.to === '/jobs/work-search')!;
    expect(workSearch.keywords).toContain('pipeline');
    expect(workSearch.keywords).toContain('unemployment');
  });
});

describe('workspaceHref', () => {
  it('lands a guest on the first page they can open, a member on the first page', () => {
    const apply = JOBS_WORKSPACES.find((workspace) => workspace.id === 'apply')!;
    expect(workspaceHref(apply, true)).toBe('/jobs/resumes');
    expect(workspaceHref(apply, false)).toBe('/jobs/resumes');
    const hiring = JOBS_WORKSPACES.find((workspace) => workspace.id === 'employer')!;
    expect(workspaceHref(hiring, false)).toBe('/jobs/employer');
  });
});

describe('destination flags', () => {
  it('ties the extension help pages to the Companion module', () => {
    const help = JOBS_DESTINATIONS.filter((place) => place.to.includes('browser-extension'));
    expect(help.map((place) => place.flag)).toEqual(['jobs_extension', 'jobs_extension']);
    const letters = JOBS_DESTINATIONS.find((place) => place.to === '/jobs/apply/cover-letters')!;
    expect(letters.flag).toBe('jobs_writing_kit');
  });
});
