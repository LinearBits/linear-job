// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook as rtlRenderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import { writeSignedInHint } from '@/store/auth/signedInHint';
import {
  resetJobsAccountScopeForTests,
  setJobsAccountScope,
  type JobsAuthState,
} from '@jobs/store/jobsAccountScope';
import {
  recordRecentJob,
  recordRecentJobSearch,
  recordViewedJob,
  useJobsUiPrefs,
} from './useJobsUiPrefs';

const PREFS_KEY = 'linearbits:jobs:ui-prefs:v1';

let runtime = createTestRuntime();
const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(RuntimeProvider, { runtime, children });
const renderHook = <T>(callback: () => T) => rtlRenderHook(callback, { wrapper });

/** A definite answer from auth: this account (null: signed out). */
function settledAs(userId: string | null, extra: Partial<JobsAuthState> = {}) {
  setJobsAccountScope(
    {
      configured: true,
      loading: false,
      authUnavailable: false,
      userId,
      isAnonymous: userId === null,
      impersonating: false,
      ...extra,
    },
    runtime,
  );
}

/** Auth has not answered yet (cold load), or `/api/auth/me` failed. */
function unsettled(extra: Partial<JobsAuthState> = {}) {
  setJobsAccountScope(
    {
      configured: true,
      loading: true,
      authUnavailable: false,
      userId: null,
      isAnonymous: true,
      impersonating: false,
      ...extra,
    },
    runtime,
  );
}

function stored(key: string) {
  return JSON.parse(window.localStorage.getItem(key) ?? '{}') as Record<string, unknown>;
}

describe('useJobsUiPrefs', () => {
  beforeEach(() => {
    runtime = createTestRuntime();
    window.localStorage.clear();
    resetJobsAccountScopeForTests(runtime);
  });

  it('keeps each account’s hidden companies and recents to itself on a shared browser', () => {
    settledAs(null);
    const { result, rerender } = renderHook(() => useJobsUiPrefs());
    act(() => result.current.update((prev) => ({ ...prev, hiddenCompanies: ['guest-hidden'] })));
    act(() =>
      recordRecentJobSearch({ query: 'guest search', location: '', remote: false }, runtime),
    );

    settledAs('user-a');
    rerender();
    expect(result.current.prefs.hiddenCompanies).toEqual([]);
    expect(result.current.prefs.recentSearches).toEqual([]);
    act(() => result.current.update((prev) => ({ ...prev, hiddenCompanies: ['a-hidden'] })));
    act(() => recordRecentJob({ id: 'job-a', title: 'A role', company: 'Acme' }, runtime));

    settledAs('user-b');
    rerender();
    expect(result.current.prefs.hiddenCompanies).toEqual([]);
    expect(result.current.prefs.recentJobs).toEqual([]);

    settledAs(null);
    rerender();
    expect(result.current.prefs.hiddenCompanies).toEqual(['guest-hidden']);
    expect(result.current.prefs.recentSearches.map((item) => item.query)).toEqual(['guest search']);
    expect(result.current.prefs.recentJobs).toEqual([]);

    settledAs('user-a');
    rerender();
    expect(result.current.prefs.hiddenCompanies).toEqual(['a-hidden']);
    expect(result.current.prefs.recentJobs.map((item) => item.id)).toEqual(['job-a']);
  });

  it('files a cold load under the remembered account, and nothing under the guest', () => {
    // Auth still loading, no account remembered on this browser: nothing is written.
    unsettled();
    recordViewedJob('job-cold', runtime);
    expect(window.localStorage.getItem(PREFS_KEY)).toBeNull();

    // A member opening /jobs/search?job=… cold: the last verified account is theirs.
    writeSignedInHint(true, 'user-a');
    unsettled();
    const { result } = renderHook(() => useJobsUiPrefs());
    recordViewedJob('job-cold', runtime);
    expect(stored(`${PREFS_KEY}:account:user-a`).viewedJobIds).toEqual(['job-cold']);
    expect(window.localStorage.getItem(PREFS_KEY)).toBeNull();
    expect(result.current.prefs.hiddenCompanies).toEqual([]);
  });

  it('toggles density, hidden jobs, starred companies, dismissed actions, and interview checklists', () => {
    const { result } = renderHook(() => useJobsUiPrefs());

    expect(result.current.prefs.density).toBe('compact');
    expect(result.current.prefs.pipelineView).toBe('table');

    act(() => result.current.toggleDensity());
    expect(result.current.prefs.density).toBe('comfortable');

    act(() => result.current.toggleHiddenJob('job-1'));
    expect(result.current.prefs.hiddenJobIds).toEqual(['job-1']);
    act(() => result.current.clearHiddenJobs());
    expect(result.current.prefs.hiddenJobIds).toEqual([]);

    act(() => result.current.toggleStarCompany('acme'));
    expect(result.current.prefs.starredCompanies).toEqual(['acme']);
    act(() => result.current.toggleStarCompany('acme'));
    expect(result.current.prefs.starredCompanies).toEqual([]);

    act(() => result.current.dismissAction('act-1'));
    expect(result.current.prefs.dismissedActions).toEqual(['act-1']);
    act(() => result.current.restoreDismissedActions());
    expect(result.current.prefs.dismissedActions).toEqual([]);

    act(() => result.current.toggleInterviewCheckItem('iv-1', 'prep-system'));
    expect(result.current.prefs.interviewChecklists['iv-1']).toEqual(['prep-system']);
    act(() => result.current.toggleInterviewCheckItem('iv-1', 'prep-system'));
    expect(result.current.prefs.interviewChecklists['iv-1']).toEqual([]);
  });

  it('deduplicates and caps recent job searches to 5 entries', () => {
    const { result } = renderHook(() => useJobsUiPrefs());

    act(() => {
      for (let i = 1; i <= 6; i += 1) {
        recordRecentJobSearch({ query: `role-${i}`, location: 'Remote', remote: true }, runtime);
      }
      recordRecentJobSearch({ query: 'ROLE-2', location: 'Remote', remote: true }, runtime);
    });

    expect(result.current.prefs.recentSearches).toHaveLength(5);
    expect(result.current.prefs.recentSearches[0]?.query).toBe('ROLE-2');
    expect(result.current.prefs.recentSearches.map((item) => item.query)).not.toContain('role-1');
  });

  it('remembers viewed roles most recent first, without duplicates, capped at 200', () => {
    const { result } = renderHook(() => useJobsUiPrefs());

    act(() => {
      for (let i = 1; i <= 205; i += 1) recordViewedJob(`job-${i}`, runtime);
      recordViewedJob('job-10', runtime);
    });

    expect(result.current.prefs.viewedJobIds).toHaveLength(200);
    expect(result.current.prefs.viewedJobIds[0]).toBe('job-10');
    expect(result.current.prefs.viewedJobIds.filter((id) => id === 'job-10')).toHaveLength(1);
    expect(result.current.prefs.viewedJobIds).not.toContain('job-1');
  });

  it('hides and unhides one role without toggling an already hidden one back', () => {
    const { result } = renderHook(() => useJobsUiPrefs());

    act(() => result.current.hideJob('job-1'));
    act(() => result.current.hideJob('job-1'));
    expect(result.current.prefs.hiddenJobIds).toEqual(['job-1']);
    act(() => result.current.unhideJob('job-1'));
    expect(result.current.prefs.hiddenJobIds).toEqual([]);
  });

  it('keeps a new star past 100 starred companies, dropping the oldest', () => {
    const starred = Array.from({ length: 100 }, (_, i) => `company-${i}`);
    window.localStorage.setItem(PREFS_KEY, JSON.stringify({ starredCompanies: starred }));
    const { result } = renderHook(() => useJobsUiPrefs());

    act(() => result.current.toggleStarCompany('newest'));

    const after = result.current.prefs.starredCompanies;
    expect(after).toHaveLength(100);
    expect(after.at(-1)).toBe('newest');
    expect(after).not.toContain('company-0');
    expect(stored(PREFS_KEY).starredCompanies).toEqual(after);
  });

  it('keeps the newest 20 dismissed actions, without repeats', () => {
    const dismissed = Array.from({ length: 20 }, (_, i) => `act-${i}`);
    window.localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({ dismissedActions: [...dismissed, 'act-0', 'act-20'] }),
    );
    const { result } = renderHook(() => useJobsUiPrefs());
    expect(result.current.prefs.dismissedActions).toHaveLength(20);
    expect(result.current.prefs.dismissedActions).not.toContain('act-0');
    expect(result.current.prefs.dismissedActions.at(-1)).toBe('act-20');

    act(() => result.current.dismissAction('newest'));

    const after = result.current.prefs.dismissedActions;
    expect(after).toHaveLength(20);
    expect(after.at(-1)).toBe('newest');
    expect(after).not.toContain('act-1');
    expect(new Set(after).size).toBe(after.length);
  });

  it('keeps recently viewed postings newest first, without repeats', () => {
    recordRecentJob({ id: 'a', title: 'Backend Engineer', company: 'Acme' }, runtime);
    recordRecentJob({ id: 'b', title: 'Data Engineer', company: 'Globex' }, runtime);
    recordRecentJob({ id: 'a', title: 'Backend Engineer', company: 'Acme' }, runtime);
    const { result } = renderHook(() => useJobsUiPrefs());
    expect(result.current.prefs.recentJobs.map((job) => job.id)).toEqual(['a', 'b']);
  });

  it('drops malformed stored values for the newer preferences', () => {
    window.localStorage.setItem(
      'linearbits:jobs:ui-prefs:v1',
      JSON.stringify({
        hiddenCompanies: ['acme', 3],
        snoozedApplications: { a1: '2026-12-01T00:00:00Z', a2: 'soon' },
        payTarget: { amount: -5, currency: 'USD' },
        favoriteAnswers: 'nope',
      }),
    );
    const { result } = renderHook(() => useJobsUiPrefs());
    expect(result.current.prefs.hiddenCompanies).toEqual(['acme']);
    expect(Object.keys(result.current.prefs.snoozedApplications)).toEqual(['a1']);
    expect(result.current.prefs.payTarget).toBeNull();
    expect(result.current.prefs.favoriteAnswers).toEqual([]);
  });

  it('drops corrupt recent searches and checklists instead of crashing on them', () => {
    window.localStorage.setItem(
      'linearbits:jobs:ui-prefs:v1',
      JSON.stringify({
        recentSearches: [
          null,
          { query: 7 },
          { query: 'go', location: '', remote: false, savedAt: 'x' },
        ],
        interviewChecklists: { iv1: 'nope', iv2: ['a', 3] },
        hiddenJobIds: ['j1', 2, 'j2'],
        starredCompanies: [{}, 'acme'],
      }),
    );
    const { result } = renderHook(() => useJobsUiPrefs());
    expect(result.current.prefs.recentSearches.map((item) => item.query)).toEqual(['go']);
    expect(result.current.prefs.interviewChecklists).toEqual({ iv2: ['a'] });
    expect(result.current.prefs.hiddenJobIds).toEqual(['j1', 'j2']);
    expect(result.current.prefs.starredCompanies).toEqual(['acme']);
    expect(() =>
      act(() => recordRecentJobSearch({ query: 'rust', location: '', remote: false }, runtime)),
    ).not.toThrow();
    act(() => result.current.toggleInterviewCheckItem('iv1', 'prep'));
    expect(result.current.prefs.interviewChecklists['iv1']).toEqual(['prep']);
  });

  it('ignores an overflowing pay target', () => {
    window.localStorage.setItem(
      'linearbits:jobs:ui-prefs:v1',
      '{"payTarget":{"amount":1e999,"currency":"USD"}}',
    );
    const { result } = renderHook(() => useJobsUiPrefs());
    expect(result.current.prefs.payTarget).toBeNull();
  });

  it('re-reads only when another tab writes these preferences', () => {
    window.localStorage.setItem('linearbits:jobs:ui-prefs:v1', '{"density":"comfortable"}');
    const { result } = renderHook(() => useJobsUiPrefs());
    const before = result.current.prefs;
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'linearbits:jobs:studio:v1' }));
    });
    expect(result.current.prefs).toBe(before);
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'linearbits:jobs:ui-prefs:v1' }));
    });
    expect(result.current.prefs).not.toBe(before);
  });

  it('keeps sibling hooks in sync during QuotaExceededError, isolates accounts, and recovers when storage clears', () => {
    settledAs('user-a');
    const hook1 = renderHook(() => useJobsUiPrefs());
    const hook2 = renderHook(() => useJobsUiPrefs());
    const spy = vi.spyOn(window.localStorage, 'setItem');
    const origSetItem = spy.getMockImplementation();
    let shouldFail = true;
    spy.mockImplementation((key, val) => {
      if (shouldFail) throw new DOMException('Quota exceeded', 'QuotaExceededError');
      if (origSetItem) return origSetItem.call(window.localStorage, key, val);
    });
    try {
      act(() => hook1.result.current.hideJob('job-quota-1'));
      expect(hook1.result.current.prefs.hiddenJobIds).toEqual(['job-quota-1']);
      expect(hook2.result.current.prefs.hiddenJobIds).toEqual(['job-quota-1']);
      expect(hook1.result.current.persistenceWarning).toMatch(/browser storage/i);

      act(() => hook1.result.current.toggleDensity());
      expect(hook1.result.current.prefs.density).toBe('comfortable');
      expect(hook1.result.current.prefs.hiddenJobIds).toEqual(['job-quota-1']);
      expect(hook2.result.current.prefs.density).toBe('comfortable');
      expect(hook2.result.current.prefs.hiddenJobIds).toEqual(['job-quota-1']);

      // Switching accounts must not leak user-a's in-memory fallback.
      settledAs('user-b');
      hook1.rerender();
      expect(hook1.result.current.prefs.hiddenJobIds).toEqual([]);
      expect(hook1.result.current.prefs.density).toBe('compact');

      settledAs('user-a');
      hook1.rerender();
      hook2.rerender();
      expect(hook1.result.current.prefs.hiddenJobIds).toEqual(['job-quota-1']);

      shouldFail = false;
      spy.mockRestore();
      act(() => hook1.result.current.hideJob('job-quota-2'));
      expect(hook1.result.current.persistenceWarning).toBeNull();
      expect(stored(`${PREFS_KEY}:account:user-a`).hiddenJobIds).toEqual([
        'job-quota-1',
        'job-quota-2',
      ]);
    } finally {
      spy.mockRestore();
    }
  });
});
