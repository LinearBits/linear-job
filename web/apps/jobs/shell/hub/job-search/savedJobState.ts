/**
 * The signed-in seeker's saved marks on roles: shortlist bookmarks, watched
 * companies, and mutes. Loaded once per account and session (opening another
 * role reads the cache instead of refetching every list), patched in place by
 * the toggles that change them, and dropped when the Jobs account scope moves
 * to someone else.
 */
import { useEffect, useSyncExternalStore } from 'react';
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

let state: SavedJobState = emptyState(jobsAccountScope());
let inflight: Partial<Record<Kind, Promise<void>>> = {};
const generations: Record<Kind, number> = { bookmarks: 0, watches: 0, mutes: 0 };
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function current(): SavedJobState {
  const account = jobsAccountScope();
  if (state.account !== account) {
    state = emptyState(account);
    inflight = {};
  }
  return state;
}

function patch(account: string, next: Partial<SavedJobState>) {
  if (current().account !== account) return;
  state = { ...state, ...next };
  emit();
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
function load(kind: Kind, force = false): void {
  const snap = current();
  if (!force && (loaded(snap, kind) || inflight[kind])) return;
  const account = snap.account;
  const generation = (generations[kind] += 1);
  const apply = (next: Partial<SavedJobState>) => {
    if (generations[kind] === generation) patch(account, next);
  };
  let task: Promise<void>;
  if (kind === 'bookmarks') {
    if (snap.bookmarksFailed) patch(account, { bookmarksFailed: false });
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
      if (inflight[kind] === tracked) delete inflight[kind];
    });
  inflight[kind] = tracked;
}

/** Loads (once per account) every saved-mark list the signed-in seeker has. */
export function ensureSavedJobState(): void {
  load('bookmarks');
  load('watches');
  load('mutes');
}

/** Reads the shortlist again after a failed load. */
export function retryBookmarks(): void {
  load('bookmarks', true);
}

/** The cached saved marks for the current account, outside React. */
export function readSavedJobState(): SavedJobState {
  return current();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The cached saved marks; loads them while `signedIn` (guests never load any). */
export function useSavedJobState(signedIn: boolean): SavedJobState {
  const snap = useSyncExternalStore(subscribe, current, current);
  useEffect(() => {
    if (signedIn) ensureSavedJobState();
  }, [signedIn, snap.account]);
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
  bookmark: JobBookmarkItem,
  job: Pick<JobSummary, 'id' | 'title' | 'companyName' | 'location' | 'remote'>,
): void {
  const snap = current();
  if (snap.bookmarks === null) {
    load('bookmarks', true);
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
  patch(snap.account, { bookmarks: [full, ...rest] });
}

export function forgetBookmark(job: Pick<JobSummary, 'id' | 'canonicalJobId'>): void {
  const snap = current();
  if (snap.bookmarks === null) {
    load('bookmarks', true);
    return;
  }
  patch(snap.account, { bookmarks: snap.bookmarks.filter((b) => !sameJob(b, job)) });
}

export function setCompanyWatched(companyId: string, watched: boolean): void {
  const snap = current();
  if (snap.watchedCompanyIds === null) {
    load('watches', true);
    return;
  }
  const next = new Set(snap.watchedCompanyIds);
  if (watched) next.add(companyId);
  else next.delete(companyId);
  patch(snap.account, { watchedCompanyIds: next });
}

export function rememberMute(mute: JobMuteItem): void {
  const snap = current();
  if (snap.mutes === null) {
    load('mutes', true);
    return;
  }
  patch(snap.account, { mutes: [mute, ...snap.mutes.filter((m) => m.id !== mute.id)] });
}

export function forgetMute(id: string): void {
  const snap = current();
  if (snap.mutes === null) {
    load('mutes', true);
    return;
  }
  patch(snap.account, { mutes: snap.mutes.filter((m) => m.id !== id) });
}

/** Test helper: drop every cached list and pending load. */
export function resetSavedJobStateForTests(): void {
  state = emptyState(jobsAccountScope());
  inflight = {};
  for (const kind of Object.keys(generations) as Kind[]) generations[kind] += 1;
  emit();
}
