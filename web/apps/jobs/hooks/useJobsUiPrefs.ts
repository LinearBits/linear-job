import { useCallback, useEffect, useState } from 'react';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  JOBS_UI_PREFS_KEY,
  jobsAccountScope,
  jobsAccountScopeWritable,
  scopedJobsKey,
} from '@jobs/store/jobsAccountScope';

type JobsUiDensity = 'compact' | 'comfortable';
type PipelineViewMode = 'table' | 'board';

export interface RecentJobSearch {
  query: string;
  company?: string;
  location: string;
  remote: boolean;
  savedAt: string;
}

/** A posting the user opened, for Find jobs' "Recently viewed" list. */
export interface RecentJob {
  id: string;
  title: string;
  company: string;
  location?: string;
  viewedAt: string;
}

/** The pay a user aims for, set on Salaries and offered as a Find jobs filter. */
interface PayTarget {
  amount: number;
  currency: string;
}

export interface JobsUiPrefsState {
  density: JobsUiDensity;
  pipelineView: PipelineViewMode;
  weeklyGoal: number;
  recentSearches: RecentJobSearch[];
  dismissedActions: string[];
  hiddenJobIds: string[];
  viewedJobIds: string[];
  starredCompanies: string[];
  interviewChecklists: Record<string, string[]>;
  /** Companies whose postings Find jobs hides (lower-cased names). */
  hiddenCompanies: string[];
  /** Most recently opened postings first. */
  recentJobs: RecentJob[];
  /** Home cards the user turned off, by card id. */
  homeHiddenCards: string[];
  /** Home card order, by card id; ids not listed keep their default place. */
  homeCardOrder: string[];
  /** Tracker applications snoozed until an ISO date-time, by application id. */
  snoozedApplications: Record<string, string>;
  /** Skills starred on Market trends, as shown there. */
  watchedSkills: string[];
  payTarget: PayTarget | null;
  /** Writing Kit answer ids starred as favorites. */
  favoriteAnswers: string[];
}

/** Each account reads and writes its own copy of the prefs (see jobsAccountScope). */
const storageKey = (runtime: AppRuntime = currentAppRuntime()) =>
  scopedJobsKey(JOBS_UI_PREFS_KEY, jobsAccountScope(runtime));
const VIEWED_LIMIT = 200;
const CHANGE_EVENT = 'linearbits:jobs-ui-prefs-changed';

const RECENT_JOBS_LIMIT = 12;
/** Past it the oldest star drops, so a new one always sticks. */
const STARRED_COMPANIES_LIMIT = 100;
const DISMISSED_ACTIONS_LIMIT = 20;

const strings = (value: unknown, limit: number): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string').slice(0, limit)
    : [];

/** The newest `limit` distinct strings of a list that grows at its end (hidden jobs). */
const lastStrings = (value: unknown, limit: number): string[] =>
  Array.isArray(value)
    ? [...new Set(value.filter((item): item is string => typeof item === 'string'))].slice(-limit)
    : [];

interface PrefsFallbackState {
  byKey: Map<string, JobsUiPrefsState>;
  failedKeys: Set<string>;
}

const PREFS_FALLBACK_TOKEN = createRuntimeToken<PrefsFallbackState>('jobs/ui-prefs-fallback');

function fallbackState(runtime: AppRuntime): PrefsFallbackState {
  return runtime.get(PREFS_FALLBACK_TOKEN, (rt) => {
    const state: PrefsFallbackState = { byKey: new Map(), failedKeys: new Set() };
    rt.onAccountReset(() => {
      state.byKey.clear();
      state.failedKeys.clear();
    });
    return state;
  });
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function isRecentSearch(value: unknown): value is RecentJobSearch {
  return (
    isRecord(value) &&
    typeof value.query === 'string' &&
    (value.company === undefined || typeof value.company === 'string') &&
    typeof value.location === 'string' &&
    typeof value.remote === 'boolean' &&
    typeof value.savedAt === 'string'
  );
}

function checklists(value: unknown): Record<string, string[]> {
  if (!isRecord(value)) return {};
  const out: Record<string, string[]> = {};
  for (const [id, items] of Object.entries(value)) {
    if (Array.isArray(items)) out[id] = strings(items, 50);
  }
  return out;
}

const DEFAULT_PREFS: JobsUiPrefsState = {
  density: 'compact',
  pipelineView: 'table',
  weeklyGoal: 10,
  recentSearches: [],
  dismissedActions: [],
  hiddenJobIds: [],
  viewedJobIds: [],
  starredCompanies: [],
  interviewChecklists: {},
  hiddenCompanies: [],
  recentJobs: [],
  homeHiddenCards: [],
  homeCardOrder: [],
  snoozedApplications: {},
  watchedSkills: [],
  payTarget: null,
  favoriteAnswers: [],
};

function readPrefs(runtime: AppRuntime = currentAppRuntime()): JobsUiPrefsState {
  if (typeof window === 'undefined') return DEFAULT_PREFS;
  const key = storageKey(runtime);
  const pending = jobsAccountScopeWritable(runtime)
    ? fallbackState(runtime).byKey.get(key)
    : undefined;
  if (pending) return pending;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<JobsUiPrefsState>;
    return {
      density: parsed.density === 'comfortable' ? 'comfortable' : 'compact',
      pipelineView: parsed.pipelineView === 'board' ? 'board' : 'table',
      weeklyGoal:
        typeof parsed.weeklyGoal === 'number' && parsed.weeklyGoal >= 1 && parsed.weeklyGoal <= 200
          ? Math.round(parsed.weeklyGoal)
          : DEFAULT_PREFS.weeklyGoal,
      recentSearches: Array.isArray(parsed.recentSearches)
        ? parsed.recentSearches.filter(isRecentSearch).slice(0, 5)
        : [],
      dismissedActions: lastStrings(parsed.dismissedActions, DISMISSED_ACTIONS_LIMIT),
      hiddenJobIds: lastStrings(parsed.hiddenJobIds, 200),
      viewedJobIds: Array.isArray(parsed.viewedJobIds)
        ? parsed.viewedJobIds
            .filter((id): id is string => typeof id === 'string')
            .slice(0, VIEWED_LIMIT)
        : [],
      starredCompanies: lastStrings(parsed.starredCompanies, STARRED_COMPANIES_LIMIT),
      interviewChecklists: checklists(parsed.interviewChecklists),
      hiddenCompanies: strings(parsed.hiddenCompanies, 100),
      recentJobs: Array.isArray(parsed.recentJobs)
        ? parsed.recentJobs
            .filter(
              (job): job is RecentJob =>
                Boolean(job) &&
                typeof job.id === 'string' &&
                typeof job.title === 'string' &&
                typeof job.company === 'string' &&
                (job.location === undefined || typeof job.location === 'string') &&
                typeof job.viewedAt === 'string',
            )
            .slice(0, RECENT_JOBS_LIMIT)
        : [],
      homeHiddenCards: strings(parsed.homeHiddenCards, 30),
      homeCardOrder: strings(parsed.homeCardOrder, 30),
      snoozedApplications: isRecord(parsed.snoozedApplications)
        ? Object.fromEntries(
            Object.entries(parsed.snoozedApplications).filter(
              ([, until]) => typeof until === 'string' && !Number.isNaN(Date.parse(until)),
            ),
          )
        : {},
      watchedSkills: strings(parsed.watchedSkills, 30),
      payTarget:
        parsed.payTarget &&
        typeof parsed.payTarget.amount === 'number' &&
        Number.isFinite(parsed.payTarget.amount) &&
        parsed.payTarget.amount > 0 &&
        typeof parsed.payTarget.currency === 'string' &&
        parsed.payTarget.currency.trim() !== ''
          ? { amount: parsed.payTarget.amount, currency: parsed.payTarget.currency }
          : null,
      favoriteAnswers: strings(parsed.favoriteAnswers, 200),
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function writePrefs(next: JobsUiPrefsState, runtime: AppRuntime = currentAppRuntime()): boolean {
  // Auth has not said whose these are yet: the change shows, but is not filed
  // under the signed-out visitor's key.
  if (typeof window === 'undefined' || !jobsAccountScopeWritable(runtime)) return false;
  const key = storageKey(runtime);
  const fb = fallbackState(runtime);
  try {
    window.localStorage.setItem(key, JSON.stringify(next));
    fb.byKey.delete(key);
    fb.failedKeys.delete(key);
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
    return true;
  } catch {
    fb.byKey.set(key, next);
    fb.failedKeys.add(key);
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
    return false;
  }
}

function updateJobsUiPrefs(
  updater: Partial<JobsUiPrefsState> | ((prev: JobsUiPrefsState) => JobsUiPrefsState),
  runtime: AppRuntime = currentAppRuntime(),
): JobsUiPrefsState {
  const prev = readPrefs(runtime);
  const next = typeof updater === 'function' ? updater(prev) : { ...prev, ...updater };
  writePrefs(next, runtime);
  return next;
}

export function recordRecentJobSearch(
  entry: Omit<RecentJobSearch, 'savedAt'>,
  runtime: AppRuntime = currentAppRuntime(),
): void {
  const q = entry.query.trim();
  const company = entry.company?.trim() ?? '';
  const loc = entry.location.trim();
  if (!q && !company && !loc && !entry.remote) return;
  updateJobsUiPrefs((prev) => {
    const deduped = prev.recentSearches.filter(
      (item) =>
        !(
          item.query.toLowerCase() === q.toLowerCase() &&
          (item.company ?? '') === company &&
          item.location.toLowerCase() === loc.toLowerCase() &&
          item.remote === entry.remote
        ),
    );
    return {
      ...prev,
      recentSearches: [
        {
          query: q,
          ...(company ? { company } : {}),
          location: loc,
          remote: entry.remote,
          savedAt: new Date().toISOString(),
        },
        ...deduped,
      ].slice(0, 5),
    };
  }, runtime);
}

/** Remembers a role the user opened, most recent first, for the "Viewed" mark on results. */
export function recordViewedJob(jobId: string, runtime: AppRuntime = currentAppRuntime()): void {
  if (!jobId || readPrefs(runtime).viewedJobIds[0] === jobId) return;
  updateJobsUiPrefs(
    (prev) => ({
      ...prev,
      viewedJobIds: [jobId, ...prev.viewedJobIds.filter((id) => id !== jobId)].slice(
        0,
        VIEWED_LIMIT,
      ),
    }),
    runtime,
  );
}

/** Remembers an opened posting for Find jobs' "Recently viewed" list. */
export function recordRecentJob(
  job: Omit<RecentJob, 'viewedAt'>,
  runtime: AppRuntime = currentAppRuntime(),
): void {
  if (!job.id) return;
  updateJobsUiPrefs(
    (prev) => ({
      ...prev,
      recentJobs: [
        { ...job, viewedAt: new Date().toISOString() },
        ...prev.recentJobs.filter((item) => item.id !== job.id),
      ].slice(0, RECENT_JOBS_LIMIT),
    }),
    runtime,
  );
}

export function useJobsUiPrefs() {
  const runtime = useAppRuntime();
  const [read, setRead] = useState(() => ({
    scope: jobsAccountScope(runtime),
    prefs: readPrefs(runtime),
  }));
  // Another account signed in on this device: its own preferences, from this render on.
  const scope = jobsAccountScope(runtime);
  let prefs = read.prefs;
  if (read.scope !== scope) {
    prefs = readPrefs(runtime);
    setRead({ scope, prefs });
  }
  const setPrefs = useCallback(
    (next: JobsUiPrefsState) => setRead({ scope: jobsAccountScope(runtime), prefs: next }),
    [runtime],
  );

  useEffect(() => {
    const sync = () => setPrefs(readPrefs(runtime));
    // Another tab writing any other key (drafts, studio pins…) leaves these alone.
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === storageKey(runtime)) sync();
    };
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, [runtime, setPrefs]);

  const update = useCallback(
    (updater: Partial<JobsUiPrefsState> | ((prev: JobsUiPrefsState) => JobsUiPrefsState)) => {
      setPrefs(updateJobsUiPrefs(updater, runtime));
    },
    [runtime, setPrefs],
  );

  const toggleDensity = useCallback(() => {
    update((prev) => ({
      ...prev,
      density: prev.density === 'compact' ? 'comfortable' : 'compact',
    }));
  }, [update]);

  const toggleHiddenJob = useCallback(
    (jobId: string) => {
      update((prev) => {
        const exists = prev.hiddenJobIds.includes(jobId);
        return {
          ...prev,
          hiddenJobIds: exists
            ? prev.hiddenJobIds.filter((id) => id !== jobId)
            : [...prev.hiddenJobIds, jobId].slice(-200),
        };
      });
    },
    [update],
  );

  const hideJob = useCallback(
    (jobId: string) => {
      update((prev) =>
        prev.hiddenJobIds.includes(jobId)
          ? prev
          : { ...prev, hiddenJobIds: [...prev.hiddenJobIds, jobId].slice(-200) },
      );
    },
    [update],
  );

  const unhideJob = useCallback(
    (jobId: string) => {
      update((prev) => ({ ...prev, hiddenJobIds: prev.hiddenJobIds.filter((id) => id !== jobId) }));
    },
    [update],
  );

  const clearHiddenJobs = useCallback(() => {
    update({ hiddenJobIds: [] });
  }, [update]);

  const toggleStarCompany = useCallback(
    (slug: string) => {
      update((prev) => {
        const exists = prev.starredCompanies.includes(slug);
        return {
          ...prev,
          starredCompanies: exists
            ? prev.starredCompanies.filter((s) => s !== slug)
            : [...prev.starredCompanies, slug].slice(-STARRED_COMPANIES_LIMIT),
        };
      });
    },
    [update],
  );

  const dismissAction = useCallback(
    (actionId: string) => {
      update((prev) => ({
        ...prev,
        dismissedActions: lastStrings(
          [...prev.dismissedActions, actionId],
          DISMISSED_ACTIONS_LIMIT,
        ),
      }));
    },
    [update],
  );

  const restoreDismissedActions = useCallback(() => {
    update({ dismissedActions: [] });
  }, [update]);

  const toggleInterviewCheckItem = useCallback(
    (interviewId: string, itemId: string) => {
      update((prev) => {
        const current = prev.interviewChecklists[interviewId] ?? [];
        const next = current.includes(itemId)
          ? current.filter((id) => id !== itemId)
          : [...current, itemId];
        return {
          ...prev,
          interviewChecklists: { ...prev.interviewChecklists, [interviewId]: next },
        };
      });
    },
    [update],
  );

  return {
    prefs,
    persistenceWarning:
      jobsAccountScopeWritable(runtime) &&
      fallbackState(runtime).failedKeys.has(storageKey(runtime))
        ? 'Could not save preferences to browser storage; changes apply for this session only.'
        : null,
    update,
    toggleDensity,
    toggleHiddenJob,
    hideJob,
    unhideJob,
    clearHiddenJobs,
    toggleStarCompany,
    dismissAction,
    restoreDismissedActions,
    toggleInterviewCheckItem,
  };
}
