/**
 * The signed-in seeker's saved marks on roles: shortlist bookmarks, watched
 * companies, and mutes. Loaded once per account and session (opening another
 * role reads the cache instead of refetching every list), patched in place by
 * the toggles that change them, and dropped when the Jobs account scope moves
 * to someone else.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  listCompanyWatches,
  listJobBookmarksPage,
  listJobMutes,
  type JobBookmarkItem,
  type JobMuteItem,
} from '@jobs/shell/jobs/data/featuresApi';
import type { JobSummary } from '@jobs/lib/types/jobTypes';
import { jobsAccountScope } from '@jobs/store/jobsAccountScope';

export interface SavedJobState {
  account: string;
  /** Every collection's bookmarks, newest priority first; `null` until loaded. */
  bookmarks: JobBookmarkItem[] | null;
  /** The last bookmark read failed (the list stays unloaded so a retry can fill it). */
  bookmarksFailed: boolean;
  watchedCompanyIds: ReadonlySet<string> | null;
  mutes: JobMuteItem[] | null;
}

type Kind = 'bookmarks' | 'watches' | 'mutes';

const PAGE = 200;
const MAX_PAGES = 5;

function emptyState(account: string): SavedJobState {
  return { account, bookmarks: null, bookmarksFailed: false, watchedCompanyIds: null, mutes: null };
}

interface SavedJobStore {
  state: SavedJobState;
  inflight: Partial<Record<Kind, Promise<void>>>;
  generations: Record<Kind, number>;
  listeners: Set<() => void>;
}

const SAVED_JOB_STATE_TOKEN = createRuntimeToken<SavedJobStore>('jobs/saved-job-state');

function getStore(runtime: AppRuntime): SavedJobStore {
  return runtime.get(SAVED_JOB_STATE_TOKEN, (rt) => {
    const store: SavedJobStore = {
      state: emptyState(jobsAccountScope(rt)),
      inflight: {},
      generations: { bookmarks: 0, watches: 0, mutes: 0 },
      listeners: new Set(),
    };
    rt.onAccountReset(() => {
      store.state = emptyState(jobsAccountScope(rt));
      store.inflight = {};
      for (const kind of Object.keys(store.generations) as Kind[]) store.generations[kind] += 1;
      emit(store);
    });
    return store;
  });
}

function emit(store: SavedJobStore) {
  for (const listener of store.listeners) listener();
}

function current(runtime: AppRuntime, store: SavedJobStore): SavedJobState {
  const account = jobsAccountScope(runtime);
  if (store.state.account !== account) {
    store.state = emptyState(account);
    store.inflight = {};
  }
  return store.state;
}

function patch(
  runtime: AppRuntime,
  store: SavedJobStore,
  account: string,
  next: Partial<SavedJobState>,
) {
  if (current(runtime, store).account !== account) return;
  store.state = { ...store.state, ...next };
  emit(store);
}

async function fetchBookmarks(): Promise<JobBookmarkItem[] | null> {
  const all: JobBookmarkItem[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const rows = await listJobBookmarksPage(PAGE, page * PAGE);
    if (rows === null) return page === 0 ? null : all;
    all.push(...rows);
    if (rows.length < PAGE) break;
  }
  return all;
}

function loaded(snap: SavedJobState, kind: Kind): boolean {
  if (kind === 'bookmarks') return snap.bookmarks !== null;
  if (kind === 'watches') return snap.watchedCompanyIds !== null;
  return snap.mutes !== null;
}

/**
 * Starts a read of one list. `force` replaces a pending read: a toggle that
 * lands before the first read answers refetches, so the cache never misses it.
 */
function load(runtime: AppRuntime, store: SavedJobStore, kind: Kind, force = false): void {
  const snap = current(runtime, store);
  if (!force && (loaded(snap, kind) || store.inflight[kind])) return;
  const account = snap.account;
  const generation = (store.generations[kind] += 1);
  const apply = (next: Partial<SavedJobState>) => {
    if (store.generations[kind] === generation) patch(runtime, store, account, next);
  };
  let task: Promise<void>;
  if (kind === 'bookmarks') {
    if (snap.bookmarksFailed) patch(runtime, store, account, { bookmarksFailed: false });
    task = fetchBookmarks()
      .catch(() => null)
      .then((rows) => {
        // A failed read stays unloaded so the next role (or Retry) reads it again.
        apply(rows ? { bookmarks: rows, bookmarksFailed: false } : { bookmarksFailed: true });
      });
  } else if (kind === 'watches') {
    // A failed read stays unloaded, so the next use reads it again.
    task = listCompanyWatches().then((rows) => {
      if (rows) {
        apply({ watchedCompanyIds: new Set(rows.filter((w) => w.active).map((w) => w.companyId)) });
      }
    });
  } else {
    task = listJobMutes().then((rows) => {
      if (rows) apply({ mutes: rows });
    });
  }
  const tracked = task
    .catch(() => undefined)
    .finally(() => {
      if (store.inflight[kind] === tracked) delete store.inflight[kind];
    });
  store.inflight[kind] = tracked;
}

/** Loads (once per account) every saved-mark list the signed-in seeker has. */
export function ensureSavedJobState(runtime: AppRuntime): void {
  const store = getStore(runtime);
  load(runtime, store, 'bookmarks');
  load(runtime, store, 'watches');
  load(runtime, store, 'mutes');
}

/** Reads the shortlist again after a failed load. */
export function retryBookmarks(runtime: AppRuntime): void {
  load(runtime, getStore(runtime), 'bookmarks', true);
}

/** The cached saved marks for the current account, outside React. */
export function readSavedJobState(runtime: AppRuntime): SavedJobState {
  return current(runtime, getStore(runtime));
}

/** The cached saved marks; loads them while `signedIn` (guests never load any). */
export function useSavedJobState(signedIn: boolean): SavedJobState {
  const runtime = useAppRuntime();
  const store = getStore(runtime);
  const subscribe = useCallback(
    (listener: () => void) => {
      store.listeners.add(listener);
      return () => {
        store.listeners.delete(listener);
      };
    },
    [store],
  );
  const getSnapshot = useCallback(() => current(runtime, store), [runtime, store]);
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  useEffect(() => {
    if (signedIn) ensureSavedJobState(runtime);
  }, [runtime, signedIn, snap.account]);
  return snap;
}

function sameJob(bookmark: JobBookmarkItem, job: Pick<JobSummary, 'id' | 'canonicalJobId'>) {
  return (
    bookmark.jobId === job.id || (!!job.canonicalJobId && bookmark.jobId === job.canonicalJobId)
  );
}

export function findBookmark(
  snap: SavedJobState,
  job: Pick<JobSummary, 'id' | 'canonicalJobId'>,
): JobBookmarkItem | null {
  return snap.bookmarks?.find((b) => sameJob(b, job)) ?? null;
}

/** The mute hiding this role (the role itself, or its company), if any. */
export function findMute(
  snap: SavedJobState,
  job: Pick<JobSummary, 'id' | 'companyId'>,
): JobMuteItem | null {
  return (
    snap.mutes?.find(
      (m) =>
        (m.kind === 'job' && m.targetId === job.id) ||
        (m.kind === 'company' && !!job.companyId && m.targetId === job.companyId),
    ) ?? null
  );
}

/** Records a new or updated bookmark, filling the listing fields the upsert omits. */
export function rememberBookmark(
  runtime: AppRuntime,
  bookmark: JobBookmarkItem,
  job: Pick<JobSummary, 'id' | 'title' | 'companyName' | 'location' | 'remote'>,
): void {
  const store = getStore(runtime);
  const snap = current(runtime, store);
  if (snap.bookmarks === null) {
    load(runtime, store, 'bookmarks', true);
    return;
  }
  const full: JobBookmarkItem = {
    ...bookmark,
    title: bookmark.title || job.title,
    companyName: bookmark.companyName || job.companyName,
    location: bookmark.location || job.location,
    remote: bookmark.remote ?? job.remote,
  };
  const rest = snap.bookmarks.filter((b) => b.jobId !== full.jobId && b.jobId !== job.id);
  patch(runtime, store, snap.account, { bookmarks: [full, ...rest] });
}

export function forgetBookmark(
  runtime: AppRuntime,
  job: Pick<JobSummary, 'id' | 'canonicalJobId'>,
): void {
  const store = getStore(runtime);
  const snap = current(runtime, store);
  if (snap.bookmarks === null) {
    load(runtime, store, 'bookmarks', true);
    return;
  }
  patch(runtime, store, snap.account, {
    bookmarks: snap.bookmarks.filter((b) => !sameJob(b, job)),
  });
}

export function setCompanyWatched(runtime: AppRuntime, companyId: string, watched: boolean): void {
  const store = getStore(runtime);
  const snap = current(runtime, store);
  if (snap.watchedCompanyIds === null) {
    load(runtime, store, 'watches', true);
    return;
  }
  const next = new Set(snap.watchedCompanyIds);
  if (watched) next.add(companyId);
  else next.delete(companyId);
  patch(runtime, store, snap.account, { watchedCompanyIds: next });
}

export function rememberMute(runtime: AppRuntime, mute: JobMuteItem): void {
  const store = getStore(runtime);
  const snap = current(runtime, store);
  if (snap.mutes === null) {
    load(runtime, store, 'mutes', true);
    return;
  }
  patch(runtime, store, snap.account, {
    mutes: [mute, ...snap.mutes.filter((m) => m.id !== mute.id)],
  });
}

export function forgetMute(runtime: AppRuntime, id: string): void {
  const store = getStore(runtime);
  const snap = current(runtime, store);
  if (snap.mutes === null) {
    load(runtime, store, 'mutes', true);
    return;
  }
  patch(runtime, store, snap.account, { mutes: snap.mutes.filter((m) => m.id !== id) });
}

/** Test helper: drop every cached list and pending load on the given runtime. */
export function resetSavedJobStateForTests(runtime: AppRuntime = currentAppRuntime()): void {
  const store = getStore(runtime);
  store.state = emptyState(jobsAccountScope(runtime));
  store.inflight = {};
  for (const kind of Object.keys(store.generations) as Kind[]) store.generations[kind] += 1;
  emit(store);
}
