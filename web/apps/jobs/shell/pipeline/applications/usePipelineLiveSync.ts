import { useEffect, useRef } from 'react';
import { platformFetchResult } from '@jobs/platform/api/platformClient';
import type { Application, ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import { onCompanionApplicationsChanged } from '@jobs/shell/hub/shared/useCompanionBridge';
import {
  subscribeApplicationEvents,
  wasApplicationDeletedLocally,
  type ApplicationChange,
} from './applicationEvents';

/** Changes arriving together (the stream and the Companion report the same sync) are read once. */
export const LIVE_SYNC_BATCH_MS = 250;
const MAX_IDS_PER_READ = 100;

/**
 * The applications as the server has them now: a row, or null when it is gone
 * (deleted, or not the member's). Ids that could not be read are left out.
 */
export async function readChangedApplications(
  ids: readonly string[],
): Promise<Map<string, Application | null>> {
  const found = new Map<string, Application | null>();
  for (let start = 0; start < ids.length; start += MAX_IDS_PER_READ) {
    const batch = ids.slice(start, start + MAX_IDS_PER_READ);
    if (batch.length === 1) {
      const id = batch[0]!;
      const result = await platformFetchResult<{ application?: Application }>(
        `/api/jobs/applications/${encodeURIComponent(id)}`,
      ).catch(() => null);
      if (result?.ok && result.data?.application?.id === id) found.set(id, result.data.application);
      else if (result?.status === 404) found.set(id, null);
      continue;
    }
    const result = await platformFetchResult<{ byId: Record<string, Application | null> }>(
      `/api/jobs/applications?applicationIds=${batch.map(encodeURIComponent).join(',')}`,
    ).catch(() => null);
    // Only explicit nulls represent deletions. Never remove a row for a
    // failed request or a response from an older server without byId.
    if (!result?.ok || !result.data?.byId) continue;
    for (const id of batch) {
      const row = result.data.byId[id];
      if (row === null || row?.id === id) found.set(id, row);
    }
  }
  return found;
}

/**
 * Compares two ISO-8601 timestamps to nanosecond precision so updates landing in
 * the same millisecond are still ordered unambiguously.
 */
function compareIsoInstant(a: string, b: string): number {
  const msA = Date.parse(a);
  const msB = Date.parse(b);
  if (Number.isNaN(msA) || Number.isNaN(msB)) return NaN;
  if (msA !== msB) return msA > msB ? 1 : -1;
  const frac = (iso: string) => {
    const match = /\.(\d+)/.exec(iso);
    return (match?.[1] ?? '').slice(0, 9).padEnd(9, '0');
  };
  const fracA = frac(a);
  const fracB = frac(b);
  if (fracA === fracB) return 0;
  return fracA > fracB ? 1 : -1;
}

/** True when `row` is a newer save than `current` (the server's `updatedAt`). */
export function isNewerRow(row: Application, current: Application): boolean {
  const cmp = compareIsoInstant(row.updatedAt, current.updatedAt);
  if (Number.isNaN(cmp)) return row.updatedAt !== current.updatedAt;
  return cmp > 0;
}

/** Merge a burst in one pass over the board, preserving existing row order. */
export function mergeChangedApplications(
  rows: Application[],
  fresh: ReadonlyMap<string, Application | null>,
  pending: ReadonlyMap<string, unknown>,
) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const moves: [ApplicationStatus, ApplicationStatus][] = [];
  const added: Application[] = [];
  let deleted = 0;
  let changed = false;
  for (const [id, row] of fresh) {
    if (pending.has(id)) continue;
    const current = byId.get(id);
    if (!row) {
      if (byId.delete(id)) deleted++;
    } else if (!current) {
      added.push(row);
    } else if (isNewerRow(row, current)) {
      changed = true;
      byId.set(id, row);
      if (row.status !== current.status) moves.push([current.status, row.status]);
    }
  }
  const resized = deleted > 0 || added.length > 0;
  return {
    rows: changed || resized ? [...added.reverse(), ...byId.values()] : rows,
    moves,
    resized,
    shift: added.length - deleted,
  };
}

/** The board already shows this change (a write this tab made, echoed back). */
export function alreadyShown(change: ApplicationChange, current: Application | undefined): boolean {
  if (!current || current.status !== change.status) return false;
  const cmp = compareIsoInstant(change.updatedAt, current.updatedAt);
  return !Number.isNaN(cmp) && cmp <= 0;
}

/**
 * Keeps a signed-in board live: application ids changed by the Companion, AI
 * Apply or another tab (the server's event stream, and the Companion's own
 * `applicationsChanged`) are read again and merged in; a stream that may have
 * missed changes reloads the board.
 */
export function usePipelineLiveSync({
  signedIn,
  loading,
  rows,
  refreshRows,
  reload,
}: {
  signedIn: boolean;
  /** The board is reading its list again; changes that arrive meanwhile wait for it. */
  loading: boolean;
  rows: { readonly current: readonly Application[] };
  /** False when a reload's read overtook it: the ids are read again once that settles. */
  refreshRows: (ids: readonly string[]) => Promise<boolean>;
  reload: () => void;
}): void {
  const latest = useRef({ rows, refreshRows, reload, loading });
  latest.current = { rows, refreshRows, reload, loading };
  const deferred = useRef(new Set<string>());
  const queueRef = useRef<((ids: readonly string[]) => void) | null>(null);

  useEffect(() => {
    if (!signedIn) return;
    const queued = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let live = true;
    let reading = false;
    const flush = () => {
      timer = null;
      if (reading) return;
      const ids = [...queued];
      queued.clear();
      if (ids.length === 0) return;
      reading = true;
      void latest.current.refreshRows(ids).then((applied) => {
        reading = false;
        if (!live) return;
        if (!applied) {
          for (const id of ids) deferred.current.add(id);
          if (!latest.current.loading) retryDeferred();
        }
        if (queued.size && !timer) timer = setTimeout(flush, LIVE_SYNC_BATCH_MS);
      });
    };
    const queue = (ids: readonly string[]) => {
      for (const id of ids) queued.add(id);
      if (queued.size > 0 && !timer) timer = setTimeout(flush, LIVE_SYNC_BATCH_MS);
    };
    const retryDeferred = () => {
      const ids = [...deferred.current];
      deferred.current.clear();
      queue(ids);
    };
    queueRef.current = queue;
    const stopEvents = subscribeApplicationEvents((message) => {
      if (message.kind === 'resync') {
        latest.current.reload();
        return;
      }
      const { change } = message;
      if (wasApplicationDeletedLocally(change.applicationId)) return;
      const shown = latest.current.rows.current.find((row) => row.id === change.applicationId);
      if (!alreadyShown(change, shown)) {
        queue([change.applicationId]);
      }
    });
    const stopCompanion = onCompanionApplicationsChanged(queue);
    let lastVisibleRefresh = Date.now();
    const REFRESH_STALE_MS = 15_000;
    const onResume = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastVisibleRefresh < REFRESH_STALE_MS || latest.current.loading) return;
      lastVisibleRefresh = now;
      latest.current.reload();
    };
    document?.addEventListener?.('visibilitychange', onResume);
    window?.addEventListener?.('focus', onResume);
    return () => {
      live = false;
      queueRef.current = null;
      deferred.current.clear();
      stopEvents();
      stopCompanion();
      document?.removeEventListener?.('visibilitychange', onResume);
      window?.removeEventListener?.('focus', onResume);
      if (timer) clearTimeout(timer);
    };
  }, [signedIn]);

  // Changes a reload overtook are read again once that reload has settled.
  useEffect(() => {
    if (loading || deferred.current.size === 0) return;
    const ids = [...deferred.current];
    deferred.current.clear();
    queueRef.current?.(ids);
  }, [loading]);
}
