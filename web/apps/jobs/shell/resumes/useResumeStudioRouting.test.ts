import { describe, expect, it } from 'vitest';
import {
  buildResumeSearch,
  hubResumeFromSearch,
  matchesResumeFromSearch,
  panelFromSearch,
  resumeIdFromSearch,
  viewFromSearch,
} from './useResumeStudioRouting';

const params = (search: string) => new URLSearchParams(search);

describe('résumé home routing', () => {
  it('reads a ?panel=matches link, optionally for one résumé', () => {
    expect(viewFromSearch(params('panel=matches'))).toBe('matches');
    expect(matchesResumeFromSearch(params('panel=matches&resume=r1'))).toBe('r1');
    expect(matchesResumeFromSearch(params('view=editor&resume=r1'))).toBeNull();
    expect(resumeIdFromSearch(params('panel=matches&resume=r1'))).toBeNull();
  });

  it('reads the résumé a pinned ?resume= link names, only without a view', () => {
    expect(hubResumeFromSearch(params('resume=r1'))).toBe('r1');
    expect(hubResumeFromSearch(params(''))).toBeNull();
    expect(hubResumeFromSearch(params('view=editor&resume=r1'))).toBeNull();
    expect(hubResumeFromSearch(params('panel=matches&resume=r1'))).toBeNull();
  });

  it('keeps the editor and library routes as they were', () => {
    expect(viewFromSearch(params('view=editor&resume=r1'))).toBe('editor');
    expect(viewFromSearch(params(''))).toBe('hub');
    expect(buildResumeSearch({ view: 'hub' }).toString()).toBe('');
  });

  it('routes parser and templates views under ?view= in the hub', () => {
    expect(viewFromSearch(params('view=parser'))).toBe('parser');
    expect(viewFromSearch(params('view=templates'))).toBe('templates');
    expect(buildResumeSearch({ view: 'parser' }).toString()).toBe('view=parser');
    expect(buildResumeSearch({ view: 'templates' }).toString()).toBe('view=templates');
  });

  it('reads the studio panel a reload should reopen, ignoring unknown ones', () => {
    expect(panelFromSearch(params('view=editor&resume=r1&panel=history'))).toBe('history');
    expect(panelFromSearch(params('view=editor&resume=r1&panel=nope'))).toBeNull();
    expect(panelFromSearch(params('view=editor&resume=r1'))).toBeNull();
  });
});
