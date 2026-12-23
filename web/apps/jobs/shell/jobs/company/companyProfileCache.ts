import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { getCompanyProfile } from '@jobs/shell/jobs/company/companyProfileApi';
import { type CompanyProfile } from '@jobs/lib/types/jobTypes';

type CacheEntry =
  | {
      status: 'loading';
      promise: Promise<CompanyProfile | null>;
      /** The profile a refresh replaces: shown until the new one lands. */
      previous?: CompanyProfile;
    }
  | { status: 'ready'; data: CompanyProfile; fetchedAt: number }
  | { status: 'error'; error: string; fetchedAt: number };

interface CompanyProfileCacheStore {
  cache: Map<string, CacheEntry>;
  listeners: Map<string, Set<() => void>>;
}

const COMPANY_PROFILE_TOKEN = createRuntimeToken<CompanyProfileCacheStore>(
  'jobs/company-profile-store',
);

function getStore(runtime: AppRuntime): CompanyProfileCacheStore {
  return runtime.get(COMPANY_PROFILE_TOKEN, (rt) => {
    const store: CompanyProfileCacheStore = {
      cache: new Map(),
      listeners: new Map(),
    };
    rt.onAccountReset(() => {
      store.cache.clear();
      for (const set of store.listeners.values()) {
        for (const fn of set) fn();
      }
    });
    return store;
  });
}

/** Maximum number of company profiles retained in the session cache (LRU). */
export const MAX_COMPANY_PROFILE_CACHE_ENTRIES = 200;

/** Soft TTL for unresolved / still-enriching profiles so kickstart resolve can surface. */
const PENDING_TTL_MS = 12_000;
/** Hard TTL so enriched profiles eventually pick up later worker fills. */
const READY_TTL_MS = 5 * 60_000;
const ERROR_TTL_MS = 15_000;

function touchEntry(store: CompanyProfileCacheStore, boardId: string, entry: CacheEntry) {
  store.cache.delete(boardId);
  store.cache.set(boardId, entry);
  while (store.cache.size > MAX_COMPANY_PROFILE_CACHE_ENTRIES) {
    let victim: string | undefined;
    for (const [key, value] of store.cache) {
      if (value.status !== 'loading') {
        victim = key;
        break;
      }
    }
    if (victim === undefined) {
      victim = store.cache.keys().next().value;
    }
    if (victim === undefined) break;
    store.cache.delete(victim);
  }
}

function notify(store: CompanyProfileCacheStore, boardId: string) {
  const set = store.listeners.get(boardId);
  if (!set) return;
  for (const fn of set) fn();
}

function isStale(entry: CacheEntry): boolean {
  if (entry.status === 'loading') return false;
  const age = Date.now() - entry.fetchedAt;
  if (entry.status === 'error') return age >= ERROR_TTL_MS;
  if (!entry.data.resolved || entry.data.enrichmentStatus === 'pending') {
    return age >= PENDING_TTL_MS;
  }
  return age >= READY_TTL_MS;
}

export function peekCompanyProfile(
  runtime: AppRuntime,
  boardId: string,
): CacheEntry | undefined {
  const store = getStore(runtime);
  const entry = store.cache.get(boardId);
  if (entry) {
    store.cache.delete(boardId);
    store.cache.set(boardId, entry);
  }
  return entry;
}

export function subscribeCompanyProfile(
  runtime: AppRuntime,
  boardId: string,
  fn: () => void,
): () => void {
  const store = getStore(runtime);
  let set = store.listeners.get(boardId);
  if (!set) {
    set = new Set();
    store.listeners.set(boardId, set);
  }
  set.add(fn);
  return () => {
    set!.delete(fn);
    if (set!.size === 0) store.listeners.delete(boardId);
  };
}

/** The profile to show: the cached one, or while it refreshes the one it replaces. */
export function shownCompanyProfile(entry: CacheEntry | undefined): CompanyProfile | null {
  if (entry?.status === 'ready') return entry.data;
  return entry?.status === 'loading' ? (entry.previous ?? null) : null;
}

/** Fetch (or reuse) a company profile. Safe to call on every hover open. */
export function loadCompanyProfile(
  runtime: AppRuntime,
  boardId: string,
): Promise<CompanyProfile | null> {
  const store = getStore(runtime);
  const existing = store.cache.get(boardId);
  if (existing?.status === 'loading') {
    touchEntry(store, boardId, existing);
    return existing.promise;
  }
  if (existing && !isStale(existing)) {
    touchEntry(store, boardId, existing);
    if (existing.status === 'ready') return Promise.resolve(existing.data);
    return Promise.resolve(null);
  }

  const previous = existing?.status === 'ready' ? existing.data : undefined;
  const failed = (error: string) => {
    // A failed refresh keeps the profile already on screen; it is retried after its TTL.
    touchEntry(
      store,
      boardId,
      previous
        ? { status: 'ready', data: previous, fetchedAt: Date.now() }
        : { status: 'error', error, fetchedAt: Date.now() },
    );
    notify(store, boardId);
    return previous ?? null;
  };
  // A rejected request must settle the entry too, or the popover says "Loading…" forever.
  const promise = getCompanyProfile(boardId).then(
    (res) => {
      if (!res.ok || !res.data) return failed(res.ok ? 'empty' : res.error);
      touchEntry(store, boardId, { status: 'ready', data: res.data, fetchedAt: Date.now() });
      notify(store, boardId);
      return res.data;
    },
    (error: unknown) => failed(error instanceof Error ? error.message : 'Request failed'),
  );

  touchEntry(store, boardId, { status: 'loading', promise, ...(previous ? { previous } : {}) });
  notify(store, boardId);
  return promise;
}

/** Test helper — clear session cache on the given runtime. */
export function clearCompanyProfileCache(runtime: AppRuntime) {
  const store = getStore(runtime);
  store.cache.clear();
  store.listeners.clear();
}
