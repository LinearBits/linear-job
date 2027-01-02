import { isRecord } from '@/lib/utils/isRecord';
import { createSyncStore } from '../createSyncStore';
import {
  readStorageJson,
  readStorageText,
  removeStorageValue,
  writeStorageJson,
} from '../persistence/storage';

/**
 * How the Jobs board opens for this reader: its view, default sort and work
 * mode, and which signals each posting shows. A Learn preference like the
 * editor or language prefs — the Jobs board reads it, Profile → Jobs edits it,
 * and signed-in accounts carry it in the `jobs` settings namespace.
 */

export type JobSearchView = 'grid' | 'list';
export type JobSearchSort =
  | 'relevance'
  | 'fresh'
  | 'posted'
  | 'salary'
  | 'match'
  | 'ghost'
  | 'company';
export type JobSearchWorkMode = '' | 'remote' | 'hybrid' | 'on_site';

export interface JobSearchSignals {
  salary: boolean;
  match: boolean;
  freshness: boolean;
  ghostRisk: boolean;
}

export interface JobSearchPrefs {
  /** `null` until the reader picks one: the operator's site default applies. */
  view: JobSearchView | null;
  /** `null` until the reader picks one: the operator's site default applies. */
  defaultSort: JobSearchSort | null;
  defaultWorkMode: JobSearchWorkMode;
  signals: JobSearchSignals;
  /** Last local change, so an account copy only replaces an older one. */
  updatedAt: number;
}

export const DEFAULT_JOB_SEARCH_SIGNALS: Readonly<JobSearchSignals> = {
  salary: true,
  match: true,
  freshness: true,
  ghostRisk: true,
};

export const DEFAULT_JOB_SEARCH_PREFS: Readonly<JobSearchPrefs> = {
  view: null,
  defaultSort: null,
  defaultWorkMode: '',
  signals: DEFAULT_JOB_SEARCH_SIGNALS,
  updatedAt: 0,
};

/** Key inside the account's `jobs` settings namespace. */
export const JOB_SEARCH_PREFS_SETTINGS_FIELD = 'discovery';

/**
 * The Jobs module's on-disk keys (`src/surfaces/career/jobs/store/storageKeys.ts`). Visitors
 * already saved preferences under them, so they stay the contract.
 */
const PREFS_KEY = 'linear-pad:jobs:hub-job-discovery-preferences';
const LEGACY_VIEW_KEY = 'linear-pad:jobs:hub-jobs-density';
/**
 * The account the live copy belongs to; absent while it is a signed-out
 * reader's. Kept on disk, not in a hook's memory: the next account usually
 * arrives on a fresh mount (an OAuth redirect, or Jobs opened after signing out
 * elsewhere) and must still be told the preferences on this browser are someone
 * else's.
 */
const OWNER_KEY = 'linear-pad:jobs:hub-job-discovery-preferences-owner';

/**
 * One account's copy, set aside while someone else uses this browser
 * (`<key>@<accountId>`, as other per-account local data is kept). It comes back
 * at that account's next sign-in here, so a change it had not pushed yet is not lost.
 */
function setAsideKey(accountId: string): string {
  return `${PREFS_KEY}@${accountId}`;
}

const SORTS: ReadonlySet<string> = new Set<JobSearchSort>([
  'relevance',
  'fresh',
  'posted',
  'salary',
  'match',
  'ghost',
  'company',
]);
const WORK_MODES: ReadonlySet<string> = new Set<JobSearchWorkMode>([
  '',
  'remote',
  'hybrid',
  'on_site',
]);

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/** Every field present and valid; anything unknown falls back to the default. */
export function normalizeJobSearchPrefs(raw: unknown): JobSearchPrefs {
  if (!isRecord(raw))
    return { ...DEFAULT_JOB_SEARCH_PREFS, signals: { ...DEFAULT_JOB_SEARCH_SIGNALS } };
  // The standalone board stored the view as `density`.
  const view = raw.view ?? raw.density;
  const signals = isRecord(raw.signals) ? raw.signals : {};
  return {
    view: view === 'grid' || view === 'list' ? view : null,
    defaultSort:
      typeof raw.defaultSort === 'string' && SORTS.has(raw.defaultSort)
        ? (raw.defaultSort as JobSearchSort)
        : null,
    defaultWorkMode:
      typeof raw.defaultWorkMode === 'string' && WORK_MODES.has(raw.defaultWorkMode)
        ? (raw.defaultWorkMode as JobSearchWorkMode)
        : '',
    signals: {
      salary: bool(signals.salary, true),
      match: bool(signals.match, true),
      freshness: bool(signals.freshness, true),
      ghostRisk: bool(signals.ghostRisk, true),
    },
    updatedAt:
      typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
  };
}

function loadPrefs(): JobSearchPrefs {
  const stored = readStorageJson<unknown>(PREFS_KEY, null);
  if (stored != null) return normalizeJobSearchPrefs(stored);
  const legacyView = readStorageText(LEGACY_VIEW_KEY);
  return normalizeJobSearchPrefs(legacyView ? { view: legacyView } : null);
}

const store = createSyncStore<JobSearchPrefs>(PREFS_KEY, loadPrefs);

export function getJobSearchPrefs(): JobSearchPrefs {
  return store.get();
}

/** Patch the reader's preferences; stamps the change time. */
export function updateJobSearchPrefs(patch: Partial<Omit<JobSearchPrefs, 'updatedAt'>>): void {
  store.update((prev) =>
    normalizeJobSearchPrefs({
      ...prev,
      ...patch,
      signals: { ...prev.signals, ...(patch.signals ?? {}) },
      updatedAt: Date.now(),
    }),
  );
}

/** Back to the defaults (the operator's view and sort apply again). */
export function resetJobSearchPrefs(): void {
  store.set({
    ...DEFAULT_JOB_SEARCH_PREFS,
    signals: { ...DEFAULT_JOB_SEARCH_SIGNALS },
    updatedAt: Date.now(),
  });
}

/** Take an account copy when it is newer than what this browser holds. */
export function adoptJobSearchPrefs(raw: unknown): boolean {
  if (!isRecord(raw)) return false;
  const incoming = normalizeJobSearchPrefs(raw);
  if (incoming.updatedAt <= store.get().updatedAt) return false;
  store.set(incoming);
  return true;
}

/**
 * Back to the defaults without stamping a local change, so the next account's
 * copy (any age) wins and nothing here is pushed over it.
 */
function startFromDefaults(): void {
  store.set({ ...DEFAULT_JOB_SEARCH_PREFS, signals: { ...DEFAULT_JOB_SEARCH_SIGNALS } });
}

/** The account the live copy belongs to, or null while it is a signed-out reader's. */
export function readJobSearchPrefsOwner(): string | null {
  const raw = readStorageJson<unknown>(OWNER_KEY, null);
  if (!isRecord(raw)) return null;
  return typeof raw.accountId === 'string' && raw.accountId ? raw.accountId : null;
}

/**
 * A signed-out reader starts from the defaults on top of an account's copy:
 * whatever they picked (a field that differs from the defaults) is laid over it,
 * as their change to that account's preferences would have been.
 */
function layerSignedOutPicks(base: JobSearchPrefs, picks: JobSearchPrefs): JobSearchPrefs {
  return {
    view: picks.view ?? base.view,
    defaultSort: picks.defaultSort ?? base.defaultSort,
    defaultWorkMode: picks.defaultWorkMode || base.defaultWorkMode,
    signals: {
      salary: picks.signals.salary && base.signals.salary,
      match: picks.signals.match && base.signals.match,
      freshness: picks.signals.freshness && base.signals.freshness,
      ghostRisk: picks.signals.ghostRisk && base.signals.ghostRisk,
    },
    updatedAt: picks.updatedAt,
  };
}

/**
 * Signed out: the account's copy is set aside under that account and the
 * signed-out reader starts from the defaults, so they never carry (or hand to
 * the next account that signs in) that account's preferences.
 */
export function releaseJobSearchPrefsOwner(): void {
  const owner = readJobSearchPrefsOwner();
  if (!owner) return;
  writeStorageJson(setAsideKey(owner), store.get());
  removeStorageValue(OWNER_KEY);
  startFromDefaults();
}

/**
 * Signed in: the live copy becomes this account's. Another account's copy (it
 * signed out where nothing noticed) is set aside under that account. A
 * signed-out reader's copy stays, to be pushed if it is the newer one, as on any
 * sign-in. This account's own set-aside copy comes back, with anything picked
 * while signed out since laid over it.
 */
export function claimJobSearchPrefs(accountId: string): void {
  const owner = readJobSearchPrefsOwner();
  if (owner === accountId) return;
  if (owner) {
    writeStorageJson(setAsideKey(owner), store.get());
    startFromDefaults();
  }
  const setAside = readStorageJson<unknown>(setAsideKey(accountId), null);
  if (setAside != null) {
    const own = normalizeJobSearchPrefs(setAside);
    const live = store.get();
    store.set(live.updatedAt > own.updatedAt ? layerSignedOutPicks(own, live) : own);
    removeStorageValue(setAsideKey(accountId));
  }
  writeStorageJson(OWNER_KEY, { accountId });
}

export function useJobSearchPrefs(): JobSearchPrefs {
  return store.use();
}

/** The view the board opens in: the reader's pick, else the site default. */
export function resolveJobSearchView(
  prefs: JobSearchPrefs,
  siteDefault: JobSearchView,
): JobSearchView {
  return prefs.view ?? siteDefault;
}

/** The sort a fresh search starts with: the reader's pick, else the site default. */
export function resolveJobSearchSort(
  prefs: JobSearchPrefs,
  siteDefault: Exclude<JobSearchSort, 'match'>,
): JobSearchSort {
  return prefs.defaultSort ?? siteDefault;
}
