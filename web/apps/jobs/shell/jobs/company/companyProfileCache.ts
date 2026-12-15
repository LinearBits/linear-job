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

const cache = new Map<string, CacheEntry>();
const listeners = new Map<string, Set<() => void>>();

/** Maximum number of company profiles retained in the session cache (LRU). */
export const MAX_COMPANY_PROFILE_CACHE_ENTRIES = 200;

/** Soft TTL for unresolved / still-enriching profiles so kickstart resolve can surface. */
const PENDING_TTL_MS = 12_000;
/** Hard TTL so enriched profiles eventually pick up later worker fills. */
const READY_TTL_MS = 5 * 60_000;
const ERROR_TTL_MS = 15_000;

function touchEntry(boardId: string, entry: CacheEntry) {
  cache.delete(boardId);
  cache.set(boardId, entry);
  while (cache.size > MAX_COMPANY_PROFILE_CACHE_ENTRIES) {
    let victim: string | undefined;
    for (const [key, value] of cache) {
      if (value.status !== 'loading') {
        victim = key;
        break;
      }
    }
    if (victim === undefined) {
      victim = cache.keys().next().value;
    }
    if (victim === undefined) break;
    cache.delete(victim);
  }
}

function notify(boardId: string) {
  const set = listeners.get(boardId);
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

export function peekCompanyProfile(boardId: string): CacheEntry | undefined {
  const entry = cache.get(boardId);
  if (entry) {
    cache.delete(boardId);
    cache.set(boardId, entry);
  }
  return entry;
}

export function subscribeCompanyProfile(boardId: string, fn: () => void): () => void {
  let set = listeners.get(boardId);
  if (!set) {
    set = new Set();
    listeners.set(boardId, set);
  }
  set.add(fn);
  return () => {
    set!.delete(fn);
    if (set!.size === 0) listeners.delete(boardId);
  };
}

/** The profile to show: the cached one, or while it refreshes the one it replaces. */
export function shownCompanyProfile(entry: CacheEntry | undefined): CompanyProfile | null {
  if (entry?.status === 'ready') return entry.data;
  return entry?.status === 'loading' ? (entry.previous ?? null) : null;
}

/** Fetch (or reuse) a company profile. Safe to call on every hover open. */
export function loadCompanyProfile(boardId: string): Promise<CompanyProfile | null> {
  const existing = cache.get(boardId);
  if (existing?.status === 'loading') {
    touchEntry(boardId, existing);
    return existing.promise;
  }
  if (existing && !isStale(existing)) {
    touchEntry(boardId, existing);
    if (existing.status === 'ready') return Promise.resolve(existing.data);
    return Promise.resolve(null);
  }

  const previous = existing?.status === 'ready' ? existing.data : undefined;
  const failed = (error: string) => {
    // A failed refresh keeps the profile already on screen; it is retried after its TTL.
    touchEntry(
      boardId,
      previous
        ? { status: 'ready', data: previous, fetchedAt: Date.now() }
        : { status: 'error', error, fetchedAt: Date.now() },
    );
    notify(boardId);
    return previous ?? null;
  };
  // A rejected request must settle the entry too, or the popover says "Loading…" forever.
  const promise = getCompanyProfile(boardId).then(
    (res) => {
      if (!res.ok || !res.data) return failed(res.ok ? 'empty' : res.error);
      touchEntry(boardId, { status: 'ready', data: res.data, fetchedAt: Date.now() });
      notify(boardId);
      return res.data;
    },
    (error: unknown) => failed(error instanceof Error ? error.message : 'Request failed'),
  );

  touchEntry(boardId, { status: 'loading', promise, ...(previous ? { previous } : {}) });
  notify(boardId);
  return promise;
}

/** Test helper — clear session cache. */
export function clearCompanyProfileCache() {
  cache.clear();
  listeners.clear();
}
