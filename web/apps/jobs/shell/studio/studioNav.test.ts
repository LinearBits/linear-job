import { describe, expect, it } from 'vitest';
import {
  resolveStudioRoute,
  studioPageTitle,
  STUDIO_EMPLOYER_ITEM,
  STUDIO_NAV_GROUPS,
  visibleStudioGroups,
} from './studioNav';

describe('resolveStudioRoute', () => {
  it('pins a sub-page apart from its parent page', () => {
    const interviews = resolveStudioRoute('/jobs/pipeline/interviews').pinInput;
    const scheduler = resolveStudioRoute('/jobs/pipeline/scheduler').pinInput;
    const mock = resolveStudioRoute('/jobs/pipeline/interviews/mock').pinInput;
    expect(interviews).toMatchObject({ id: 'page:interviews', to: '/jobs/pipeline/interviews' });
    expect(scheduler).toMatchObject({
      id: 'page:interviews:scheduler',
      label: 'Interviews · Scheduler',
      to: '/jobs/pipeline/scheduler',
    });
    expect(mock.id).toBe('page:interviews:mock');
    expect(resolveStudioRoute('/jobs/apply/templates').pinInput.id).toBe(
      'page:writing-kit:templates',
    );
    // Home's views keep the ids their old pages had.
    expect(resolveStudioRoute('/jobs/search').pinInput.id).toBe('page:search');
  });

  it('names the extension pages instead of falling back to Home', () => {
    const route = resolveStudioRoute('/jobs/legal/browser-extension-privacy');
    expect([route.groupLabel, route.item.label]).toEqual(['Help', 'Extension privacy policy']);
    expect(resolveStudioRoute('/jobs/support/browser-extension').item.label).toBe(
      'Extension support',
    );
  });

  it('marks items that need a logged in user to show their page with requiresAuth', () => {
    const allItems = STUDIO_NAV_GROUPS.flatMap((g) => g.items);
    const authRequiredIds = allItems.filter((i) => i.requiresAuth).map((i) => i.id);
    expect(authRequiredIds).toEqual(['inbox', 'interviews', 'ai-apply', 'writing-kit']);

    const publicIds = allItems.filter((i) => !i.requiresAuth).map((i) => i.id);
    expect(publicIds).toContain('home');
    expect(publicIds).toContain('market');
    expect(publicIds).toContain('resumes');

    expect(STUDIO_EMPLOYER_ITEM.requiresAuth).toBe(true);
  });
});

describe('studioPageTitle', () => {
  it.each([
    ['/jobs', 'Jobs'],
    ['/jobs/search', 'Find jobs · Jobs'],
    ['/jobs/companies', 'Companies · Jobs'],
    ['/jobs/pipeline', 'Applications · Pipeline · Jobs'],
    ['/jobs/pipeline/inbox', 'Inbox · Pipeline · Jobs'],
    ['/jobs/pipeline/scheduler', 'Scheduler · Pipeline · Jobs'],
    ['/jobs/market/salaries', 'Salaries · Discover · Jobs'],
    ['/jobs/apply/cover-letters', 'Cover Letters · Apply · Jobs'],
    ['/jobs/settings', 'Settings · Jobs'],
    ['/jobs/get-started', 'Get started · Jobs'],
    ['/jobs/employer/candidates', 'Hiring Studio · Jobs'],
    ['/jobs/support/browser-extension', 'Extension support · Jobs'],
  ])('titles %s "%s"', (path, title) => {
    expect(studioPageTitle(path)).toBe(title);
  });
});

describe('visibleStudioGroups', () => {
  it('drops a switched-off module’s entries and any group left empty', () => {
    const off = new Set(['jobs_market', 'jobs_inbox', 'jobs_interviews']);
    const groups = visibleStudioGroups(
      STUDIO_NAV_GROUPS,
      (item) => !item.flag || !off.has(item.flag),
    );
    const ids = groups.flatMap((group) => group.items.map((item) => item.id));
    expect(ids).not.toContain('market');
    expect(ids).not.toContain('inbox');
    expect(ids).not.toContain('interviews');
    expect(ids).toContain('tracker');
    expect(groups.map((group) => group.id)).not.toContain('discover');
  });

  it('gives every module page in the nav its flag', () => {
    const flagged = Object.fromEntries(
      STUDIO_NAV_GROUPS.flatMap((group) => group.items).map((item) => [item.id, item.flag]),
    );
    expect(flagged).toMatchObject({
      market: 'jobs_market',
      inbox: 'jobs_inbox',
      interviews: 'jobs_interviews',
      'ai-apply': 'jobs_ai_apply',
      resumes: 'jobs_resumes',
      'writing-kit': 'jobs_writing_kit',
    });
    expect(flagged.home).toBeUndefined();
    expect(flagged.tracker).toBeUndefined();
    expect(STUDIO_EMPLOYER_ITEM.flag).toBe('jobs_hiring');
  });
});
