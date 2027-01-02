import { useEffect, useRef } from 'react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { platformFetchResult } from '@jobs/platform/api/platformClient';
import { APPLICATION_ROWS } from '@jobs/shell/jobs/data/applicationReads';
import type { Application, ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import { onCompanionApplicationsChanged } from '@jobs/shell/hub/shared/useCompanionBridge';
import {
  applicationEventsSupported,
  subscribeApplicationEvents,
  wasApplicationDeletedLocally,
  type ApplicationChange,
} from './applicationEvents';

/** Changes arriving together (the stream and the Companion report the same sync) are read once. */
export const LIVE_SYNC_BATCH_MS = 250;
const MAX_IDS_PER_READ = 100;
/** The stream reports changes itself, and says when it may have missed some. */
const RESUME_STALE_MS = 5 * 60_000;
/** After a failed read, or with no stream, the return to the tab is all there is to go by. */
const RESUME_RETRY_MS = 15_000;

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
      `/api/jobs/applications?view=${APPLICATION_ROWS.view}&applicationIds=${batch.map(encodeURIComponent).join(',')}`,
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

/** The next page's rows after the ones shown; a row read twice keeps its newest save. */
export function appendRows(rows: readonly Application[], page: readonly Application[]) {
  const read = new Map(page.map((row) => [row.id, row]));
  const known = rows.map((row) => {
    const again = read.get(row.id);
    read.delete(row.id);
    return again && isNewerRow(again, row) ? again : row;
  });
  return [...known, ...read.values()];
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
  let changedDatesOrHistory = false;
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
      if (row.appliedAt !== current.appliedAt || row.historyReason !== current.historyReason) {
        changedDatesOrHistory = true;
      }
      byId.set(id, row);
      if (row.status !== current.status) moves.push([current.status, row.status]);
    }
  }
  const resized = deleted > 0 || added.length > 0;
  return {
    rows: changed || resized ? [...added.reverse(), ...byId.values()] : rows,
    moves,
    changedDatesOrHistory,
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
 * `applicationsChanged`) are read again and merged in. The board is read whole
 * again only when the stream may have missed changes, or on coming back to a tab
 * that last read it minutes ago.
 */
export function usePipelineLiveSync({
  signedIn,
  loading,
  failed,
  rows,
  refreshRows,
  reload,
}: {
  signedIn: boolean;
  /** The board is reading its list again; changes that arrive meanwhile wait for it. */
  loading: boolean;
  /** The last read of the board did not finish. */
  failed: boolean;
  rows: { readonly current: readonly Application[] };
  /** False when a reload's read overtook it: the ids are read again once that settles. */
  refreshRows: (ids: readonly string[]) => Promise<boolean>;
  reload: () => void;
}): void {
  const runtime = useAppRuntime();
  const latest = useRef({ rows, refreshRows, reload, loading, failed });
  latest.current = { rows, refreshRows, reload, loading, failed };
  const deferred = useRef(new Set<string>());
  const lastReadAt = useRef(Date.now());
  const queueRef = useRef<((ids: readonly string[]) => void) | null>(null);
  const runEpochRef = useRef(0);

  useEffect(() => {
    if (!signedIn) return;
    const epoch = ++runEpochRef.current;
    const queued = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | null = null;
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
        if (epoch !== runEpochRef.current) return;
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
    const reloadBoard = () => {
      lastReadAt.current = Date.now();
      latest.current.reload();
    };
    const stopEvents = subscribeApplicationEvents((message) => {
      if (message.kind === 'resync') {
        reloadBoard();
        return;
      }
      const { change } = message;
      if (wasApplicationDeletedLocally(change.applicationId, runtime)) return;
      const shown = latest.current.rows.current.find((row) => row.id === change.applicationId);
      if (!alreadyShown(change, shown)) {
        queue([change.applicationId]);
      }
    }, runtime);
    const stopCompanion = onCompanionApplicationsChanged(queue, runtime);
    const streamed = applicationEventsSupported();
    const onResume = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const board = latest.current;
      const staleMs = streamed && !board.failed ? RESUME_STALE_MS : RESUME_RETRY_MS;
      if (board.loading || Date.now() - lastReadAt.current < staleMs) return;
      reloadBoard();
    };
    document?.addEventListener?.('visibilitychange', onResume);
    window?.addEventListener?.('focus', onResume);
    return () => {
      runEpochRef.current += 1;
      queueRef.current = null;
      deferred.current.clear();
      stopEvents();
      stopCompanion();
      document?.removeEventListener?.('visibilitychange', onResume);
      window?.removeEventListener?.('focus', onResume);
      if (timer) clearTimeout(timer);
    };
  }, [runtime, signedIn]);

  // Changes a reload overtook are read again once that reload has settled.
  useEffect(() => {
    if (!loading) lastReadAt.current = Date.now();
    if (loading || deferred.current.size === 0) return;
    const ids = [...deferred.current];
    deferred.current.clear();
    queueRef.current?.(ids);
  }, [loading]);
}
